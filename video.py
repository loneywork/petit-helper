"""Запись экрана с прокруткой рюкзака → ячейки каждой вкладки, каждая ровно один раз.

Кадры, где панель не меняется, — одна «остановка». Ряды остановки сопоставляются с уже собранными рядами той же вкладки
по картинкам ячеек, поэтому одинаковые стопки в разных рядах не теряются и не удваиваются.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

import petit_cook as pc
from recognize import (cell_patch, count_score, detect_tab, fills_screen, find_cells, frame_by_rail, game_view, masks, read_count,
                       restore, ring_color)

SAMPLE_FPS = 30
COLS = 4
PITCH = 2.38                 # шаг сетки в радиусах кружка
VIEW = (0.07, 0.89)          # видимая часть списка по высоте кадра: ячейки за краем обрезаны
SKIP_TABS = ("furniture", "misc")  # этих предметов нет в базе иконок
MOVED = 1.5                  # средняя разница панели, с которой кадр считается изменившимся
STEADY = 3                   # столько одинаковых кадров подряд — картинка устоялась (не анимация открытия)
SAME_ROWS = 18.0             # средняя разница ячеек, при которой ряды считаются теми же
MAX_VIEWS = 7                # сколько снимков одной ячейки хранить
SEEK = 15                    # раз в столько кадров ищем, где на записи игра, пока рюкзак не открыли
DIGIT_SCALES = (0.96, 0.98, 1.0, 1.02, 1.04)
D = 16
_DISC = masks(D)[0]


class Page:
    """Непрерывно прокрученный кусок одной вкладки: номер ряда → {столбец: снимки ячейки}."""

    def __init__(self, tab, frame):
        self.tab, self.rows, self.look = tab, {}, {}
        h, w = frame.shape[:2]
        self.thumb = cv2.resize(frame, (480, round(h * 480 / w)), interpolation=cv2.INTER_AREA)

    def fit(self, rows):
        """(разница, сдвиг) — на какой ряд страницы приходится ряд 0 остановки."""
        best = (float("inf"), 0)
        for off in range(min(self.look) - max(rows), max(self.look) - min(rows) + 1):
            pairs = [(v["look"], self.look[i + off][c]) for i, row in rows.items() if i + off in self.look
                     for c, v in row.items() if c in self.look[i + off]]
            shared = sum(i + off in self.look for i in rows)
            if not pairs or shared < min(2, len(rows), len(self.look)):
                continue
            diff = float(np.mean([np.abs(a - b).mean() for a, b in pairs]))
            best = min(best, (diff + 6 * (1 - shared / len(rows)), off))
        return best

    def add(self, rows, off):
        for i, row in rows.items():
            for c, v in row.items():
                self.look.setdefault(i + off, {})[c] = v["look"]
                views = self.rows.setdefault(i + off, {}).setdefault(c, [])
                views.append(v)
                views.sort(key=lambda v: v["rank"], reverse=True)
                del views[MAX_VIEWS:]


class Stitcher:
    def __init__(self):
        self.pages, self.skipped, self.left = [], [], {}

    def grid(self, im, steady, restored):
        """Полностью видимые ячейки кадра: {ряд: {столбец: снимок}}."""
        h = im.shape[0]
        cells = [c for c in find_cells(im, restored) if c[1] - c[2] >= VIEW[0] * h and c[1] + c[2] <= VIEW[1] * h]
        if not cells:
            return {}
        r = cells[0][2]
        pitch = PITCH * r
        lines = []
        for c in sorted(cells, key=lambda c: c[1]):
            if lines and c[1] - np.mean([q[1] for q in lines[-1]]) < pitch / 2:
                lines[-1].append(c)
            else:
                lines.append([c])
        # сетка изогнута: левый край ряда зависит от высоты, запоминаем его по полным рядам
        for line in lines:
            line.sort()
            if len(line) == COLS and all(abs(b[0] - a[0] - pitch) < 0.2 * pitch for a, b in zip(line, line[1:])):
                self.left[line[0][1]] = line[0][0]
        rows, y0 = {}, np.mean([c[1] for c in lines[0]])
        for line in lines:
            y = np.mean([c[1] for c in line])
            x0 = self.left[min(self.left, key=lambda k: abs(k - y))] if self.left else line[0][0]
            for cx, cy, _ in line:
                col = round((cx - x0) / pitch)
                if not 0 <= col < COLS or abs(cx - x0 - col * pitch) > 0.3 * pitch:
                    continue
                s = int(r * 1.25)
                crop = cv2.copyMakeBorder(im[max(0, cy - s):cy + s, max(0, cx - s):cx + s], max(0, s - cy), max(0, cy + s - h),
                                          max(0, s - cx), max(0, cx + s - im.shape[1]), cv2.BORDER_REPLICATE)
                look = cv2.resize(cell_patch(crop, s, s, r), (D, D), interpolation=cv2.INTER_AREA)[_DISC]
                rows.setdefault(round((y - y0) / pitch), {})[col] = {
                    "crop": crop, "r": r, "look": look, "rank": (min(steady, STEADY), -abs(cy / h - 0.5))}
        return rows

    def add(self, frame, steady):
        im, restored = restore(frame)
        tab = detect_tab(im)
        if tab is None:
            return
        if tab in SKIP_TABS:
            if tab not in self.skipped:
                self.skipped.append(tab)
            return
        rows = self.grid(im, steady, restored)
        if not rows:
            return
        fits = [(*p.fit(rows), p) for p in self.pages if p.tab == tab]
        diff, off, page = min(fits, key=lambda f: f[0], default=(float("inf"), 0, None))
        if diff > SAME_ROWS:
            if steady < STEADY:
                return
            page, off = Page(tab, frame), 0
            self.pages.append(page)
        page.add(rows, off)


def _at(v):
    s = v["crop"].shape[0] // 2
    return v["crop"], s, s, v["r"]


def digit_scale(pages):
    """Размер цифр один на всю запись: выбираем по всем ячейкам сразу, это надёжнее подбора для каждой."""
    views = [vs[0] for p in pages if p.tab != "clothing" for row in p.rows.values() for vs in row.values()]
    return max(DIGIT_SCALES, key=lambda k: sum(count_score(*_at(v), k) for v in views[::max(1, len(views) // 100)]))


def _recognize(db, views, clothing, scale):
    # снимок, ближе всего совпавший с иконкой: на остальных ячейку могли смазать прокрутка и сжатие, закрыть курсор.
    # Первые три — самые чёткие; остальные смотрим, только если по ним предмет не узнан
    best = None
    for part in (views[:3], views[3:]):
        for v in part:
            patch, bg = cell_patch(*_at(v)), ring_color(*_at(v))
            res = {**pc.classify(db, patch, bg), "patch": patch, "bg": [float(x) for x in bg], "crop": v["crop"], "box": _at(v)[1:]}
            if best is None or (res["sure"], -res["dist"]) > (best["sure"], -best["dist"]):
                best = res
        if best["sure"]:
            break
    best.pop("dist")
    count = 1 if clothing else Counter(read_count(*_at(v), (scale,)) for v in views).most_common(1)[0][0]
    return {**best, "count": count, "clothing": clothing}


def _game(im):
    """Где игра на кадре записи: () — во весь кадр, (x0, y0, высота) — часть кадра (два монитора), None — рюкзака не видно."""
    full = restore(im)[0]
    if fills_screen(full) or detect_tab(full):
        return ()
    f = frame_by_rail(im)
    return f and f[:3]


def read_pages(path):
    """Генератор: доли готовности 0…1, последним — Stitcher со страницами. ValueError — файл не читается как видео."""
    st = yield from _read(path, None)
    if isinstance(st, tuple):  # игра занимает часть кадра: читаем запись заново, вырезая её
        st = yield from _read(path, st)
    yield st


def _read(path, box):
    """Один проход по записи. box — где игра (см. _game); без него ищем сами и, если игра не во весь кадр, возвращаем место."""
    cap = cv2.VideoCapture(str(path))
    try:
        total = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        step = max(1, round((cap.get(cv2.CAP_PROP_FPS) or SAMPLE_FPS) / SAMPLE_FPS))
        st = Stitcher()
        n, held, first, steady = 0, None, None, 0
        while cap.grab():
            n += 1
            if (n - 1) % step:
                continue
            ok, im = cap.retrieve()
            if not ok:
                continue
            if box is None and (n - 1) % (step * SEEK) == 0:
                box = _game(im)
                if box:
                    return box
            if box:
                im = game_view(im, *box)[0]
            h, w = im.shape[:2]
            panel = cv2.resize(im[int(h * VIEW[0]):int(h * VIEW[1]), int(w * 0.66):int(w * 0.99)], None, fx=0.25, fy=0.25,
                               interpolation=cv2.INTER_AREA)
            if held is not None and cv2.absdiff(panel, first).mean() < MOVED:
                held, steady = im, steady + 1
                continue
            if held is not None:
                st.add(held, steady)
                yield min(1.0, n / total) if total > 0 else 0.0
            held, first, steady = im, panel, 1
        if held is None:
            raise ValueError("not a video")
        st.add(held, steady)
        return st
    finally:
        cap.release()


def recognize_page(page, db, scale):
    """Ячейки страницы по порядку — в том же виде, что petit_cook.scan_image; box — в координатах crop."""
    clothing = page.tab == "clothing"
    todo = [page.rows[i][c] for i in sorted(page.rows) for c in sorted(page.rows[i])]
    with ThreadPoolExecutor(4) as ex:
        return list(ex.map(lambda views: _recognize(db, views, clothing, scale), todo))
