import json
import os
import secrets
from pathlib import Path

import cv2
import numpy as np

ROOT = next(p for p in Path(__file__).resolve().parents if (p / "data" / "game").is_dir())
DATA = ROOT / "data"
N = 64

# Средняя разница двух картинок одной и той же ячейки (сжатие при хранении). У разных предметов бывает от 2, поэтому не выше.
SAME_CELL = 1.5
# «уверен»: правило petit_cook.classify с порогами под расстояния этого модуля (см. research/recognition/REPORT.md)
MAX_DIST, MIN_RATIO = 16.0, 1.12


def imread(path, flags=cv2.IMREAD_COLOR):
    """cv2.imread не открывает пути с кириллицей на Windows — читаем байты сами."""
    try:
        data = np.fromfile(str(path), dtype=np.uint8)
    except OSError:
        return None
    return cv2.imdecode(data, flags) if data.size else None


def imwrite(path, img):
    ok, buf = cv2.imencode(Path(path).suffix or ".png", img)
    if ok:
        buf.tofile(str(path))
    return ok


# Запись HDR-экрана в SDR осветляет картинку: у цвета растёт самый яркий канал, остальные — в той же пропорции.
# Сила осветления бывает разной: программа записи запоминает яркость экрана один раз при запуске, а она потом меняется.
# Кривые сняты по узнанным иконкам и фонам интерфейса; ключ — яркий канал фона выбранной вкладки, значения — во что
# в такой записи превращаются уровни TONE_TO. Между снятыми кривыми берём промежуточную.
TONE_TO = (0, 64, 89, 104, 128, 144, 163, 187, 203, 212, 228, 255)
TONES = {
    89: TONE_TO,
    142: (0, 106, 142, 164, 192, 206, 216, 226, 231, 236, 240.5, 252),
    181: (0, 140, 181, 195, 216, 227, 239, 244, 247, 251, 254.7, 256),
    199: (0, 158, 199, 214, 229, 237, 244, 249, 251, 252.5, 254, 256),
}
TAB_LIGHT = 95                   # вкладка светлее этого (обычно 89) — снимок осветлён
TAB_BGR = (49.0, 70.0, 89.0)     # фон выбранной вкладки на обычном снимке
PANEL_BGR = (200, 222, 228)      # фон панели рюкзака
PANEL_X = 0.66                   # левый край списка ячеек в долях ширины кадра


def _brightest(im):
    b, g, r = cv2.split(im)
    return cv2.max(cv2.max(b, g), r)


def _tone(tab):
    """Кривая «запись → обычный снимок» для 0…255 по яркому каналу фона выбранной вкладки."""
    keys = sorted(TONES)
    t = min(max(tab, keys[0]), keys[-1])
    hi = next(k for k in keys if k >= t)
    lo = max((k for k in keys if k <= t))
    w = (t - lo) / (hi - lo) if hi > lo else 0.0
    curve = np.interp(np.arange(256), (1 - w) * np.array(TONES[lo], float) + w * np.array(TONES[hi], float), TONE_TO)
    return curve * TAB_BGR[2] / np.interp(tab, np.arange(256), curve)


def restore(im):
    """(снимок, True), если он осветлён и цвета панели рюкзака возвращены к обычным; иначе (im, False).
    Осветление узнаём по выбранной вкладке: её коричневый фон светлее обычного, но того же оттенка."""
    want = np.array(TAB_BGR) / TAB_BGR[2]
    for b in _rail_buttons(im):
        c = ring_color(im, b["x"], b["y"], b["r"])
        if not TAB_LIGHT <= c[2] <= 235 or np.abs(c / c[2] - want).max() > 0.06:
            continue
        gain = _tone(c[2]) / np.maximum(np.arange(256), 1)
        gain[0] = gain[1]
        x0 = int(im.shape[1] * PANEL_X)
        part = im[:, x0:]
        k = cv2.LUT(_brightest(part), gain.astype(np.float32))
        out = im.copy()
        out[:, x0:] = cv2.multiply(part, cv2.merge([k, k, k]), dtype=cv2.CV_8U)
        return out, True
    return im, False


def _faded(bg):
    """Не предмет: пустая ячейка (контур на фоне панели) или предмет, приглушённый фильтром рюкзака, — его кружок
    просвечивает, цвет лежит между панелью и фоном качества ближе к панели."""
    d = bg - np.array(PANEL_BGR, float)
    if np.abs(d).max() < 12 or d.min() > -5:
        return True
    fits = []
    for q in QUALITY_BG.values():
        e = np.array(q, float) - PANEL_BGR
        a = float(d @ e / (e @ e))
        fits.append((np.linalg.norm(d - a * e), a))
    miss, a = min(fits)
    return miss < 12 and a < 0.5


def find_cells(im, restored=False):
    """Кружки рюкзака [(x, y, r)]. restored — цвета возвращены restore(): серые кружки там почти сливаются с панелью
    по яркости, поэтому ищем их по отличию от цвета панели."""
    h, w = im.shape[:2]
    k = min(1.0, 1125 / h)  # Хаф на большом разрешении медленный и не точнее: считаем на ≤1125 строк
    x0, x1 = int(w * PANEL_X), int(w * 0.94)
    part = im[:, x0:x1]
    if k < 1:
        part = cv2.resize(part, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    hs = h * k
    if restored:
        diff = _brightest(cv2.absdiff(part, np.full_like(part, PANEL_BGR)))
        g = cv2.medianBlur(cv2.convertScaleAbs(diff, alpha=255 / 30), 9)
    else:
        g = cv2.medianBlur(cv2.cvtColor(part, cv2.COLOR_BGR2GRAY), 5)
    c = cv2.HoughCircles(g, cv2.HOUGH_GRADIENT, dp=1, minDist=hs * 0.08, param1=80, param2=20 if restored else 30,
                         minRadius=int(hs * 0.03), maxRadius=int(hs * 0.05))
    if c is None:
        return []
    cells = []
    for x, y, r in c[0] / k:
        x, y, r = int(round(x)) + x0, int(round(y)), int(round(r))
        if y - r < 0 or y + r >= h:
            continue
        if restored and _faded(ring_color(im, x, y, r)):
            continue
        cells.append((x, y, r))
    if not cells:
        return []
    rr = np.median([c[2] for c in cells])
    cells = [(x, y, int(rr)) for x, y, _ in cells]
    return sorted(cells, key=lambda t: (round(t[1] / rr / 2), t[0]))


_RING = np.linspace(0, 2 * np.pi, 72, endpoint=False)


def ring_color(im, x, y, r):
    xs = np.clip((x + 0.93 * r * np.cos(_RING)).astype(int), 0, im.shape[1] - 1)
    ys = np.clip((y + 0.93 * r * np.sin(_RING)).astype(int), 0, im.shape[0] - 1)
    return np.median(im[ys, xs].astype(float), axis=0)


def masks(n=N):
    yy, xx = np.mgrid[0:n, 0:n]
    c = (n - 1) / 2
    circle = (xx - c) ** 2 + (yy - c) ** 2 <= (0.86 * n / 2) ** 2
    keep = circle.copy()
    keep[(yy > n * 0.62) & (xx > n * 0.62)] = False  # число
    keep[(yy < n * 0.30) & (xx < n * 0.40)] = False  # звёзды
    keep[(yy < n * 0.30) & (xx > n * 0.45)] = False  # «Новое»
    return circle, keep


CIRCLE, KEEP = masks()


def cell_patch(im, x, y, r):
    crop = im[y - r:y + r, x - r:x + r]
    return cv2.resize(crop, (N, N), interpolation=cv2.INTER_AREA).astype(np.float32)


CUSTOM = DATA / "custom_icons"  # образцы, подписанные пользователем: картинки ячеек и index.json {файл: название}


def read_index():
    """{файл: название}. Битый index.json откладываем в index.json.bad: программа должна запуститься и запоминать дальше."""
    path = CUSTOM / "index.json"
    try:
        index = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(index, dict):
            raise ValueError("не словарь")
    except FileNotFoundError:
        return {}
    except (ValueError, OSError) as e:
        print(f"{path}: {e}; файл отложен в index.json.bad")
        try:
            os.replace(path, path.with_name("index.json.bad"))
        except OSError:
            pass
        return {}
    return {f: n for f, n in index.items() if isinstance(n, str) and Path(f).name == f}


def write_index(index):
    tmp = CUSTOM / "index.json.tmp"
    tmp.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, CUSTOM / "index.json")


def save_sample(name, patch):
    """Записать образец на диск → его id (имя файла)."""
    CUSTOM.mkdir(exist_ok=True)
    index = read_index()
    fname = f"{secrets.token_hex(6)}.png"
    imwrite(CUSTOM / fname, np.clip(patch, 0, 255).astype(np.uint8))
    write_index({**index, fname: name})
    return fname


def drop_sample(sid):
    """Удалить образец с диска → (название, картинка) или None, если его нет."""
    index = read_index()
    if sid not in index:
        return None
    name, im = index.pop(sid), imread(CUSTOM / sid)
    write_index(index)
    (CUSTOM / sid).unlink(missing_ok=True)
    return name, im


# цвет фона кружка (BGR) по качеству предмета; 3 (Stellar, золотой) — оценка, на скриншотах ещё не встречался
QUALITY_BG = {0: (198, 203, 203), 1: (187, 181, 132), 2: (165, 133, 159), 3: (60, 166, 211)}  # 3 — измерено на золотых ячейках


def _lab(bgr):
    px = np.clip(np.asarray(bgr, np.float32), 0, 255).astype(np.uint8).reshape(1, 1, 3)
    return cv2.cvtColor(px, cv2.COLOR_BGR2LAB)[0, 0].astype(float)


QUALITY_LAB = {q: _lab(c) for q, c in QUALITY_BG.items()}


def bg_quality(bg, tol=22.0):
    """Качество по цвету фона кружка или None, если цвет ни на что не похож."""
    L = _lab(bg)
    d = {q: np.linalg.norm(L - v) for q, v in QUALITY_LAB.items()}
    q = min(d, key=d.get)
    return q if d[q] < (tol * 1.6 if q == 3 else tol) else None


def _premult(rgba, n, scales):
    """Иконка → для каждого масштаба (P, T): рендер на фоне bg равен P + T·bg."""
    im = rgba.astype(np.float32)
    a = im[..., 3:] / 255
    pm = np.concatenate([im[..., :3] * a, a], 2)
    out = []
    for s in scales:
        S = max(4, int(round(n * s)))
        r = cv2.resize(pm, (S, S), interpolation=cv2.INTER_AREA)
        P = np.zeros((n, n, 3), np.float32)
        A = np.zeros((n, n), np.float32)
        off = (n - S) // 2
        a0, a1 = max(0, -off), min(S, n - off)
        P[off + a0:off + a1, off + a0:off + a1] = r[a0:a1, a0:a1, :3]
        A[off + a0:off + a1, off + a0:off + a1] = r[a0:a1, a0:a1, 3]
        out.append((P, 1 - A))
    return out


class IconDB:
    """Шаблоны иконок: грубый отбор 16×16 по всем, точное сравнение 32×32 (масштабы × сдвиги) для top-K."""
    COARSE, FINE, SHIFT, BLUR = 16, 32, 2, 0.7

    # масштаб иконки к диаметру кружка на реальных скриншотах 0.90–1.00 (медиана 0.93)
    def __init__(self, scales=(0.88, 0.91, 0.94, 0.97, 1.00), kinds=None, prior=0.15, K=24, coarse_scales=(0.90, 0.97),
                 catalog="items"):
        """catalog: "items" — предметы и существа (data/game/items.json); "clothing" — одежда (data/game/clothing.json,
        имена вида "cloth:<id>"). Это разные базы: вкладку одежды распознаём только второй (см. detect_tab)."""
        self.scales, self.coarse_scales, self.prior, self.K = tuple(scales), tuple(coarse_scales), prior, K
        self.catalog = catalog
        self.names, self.rgba, self._quality = [], [], {}
        self._flower = set()
        if catalog == "flowers":
            # только цветочные растения, бутоны и ростки (панель посадки); у всех ростков одна иконка — один шаблон
            items = json.loads((DATA / "game" / "items.json").read_text(encoding="utf-8"))
            entries, seen = [], set()
            for n, v in sorted(items.items()):
                if v.get("category") != "Flower Plant" or not v.get("icon"):
                    continue
                key = (DATA / "game" / "icons" / v["icon"]).read_bytes()
                if key in seen:
                    continue
                seen.add(key)
                entries.append((SEEDLING if n.endswith(" Seedling") else n, v["icon"], None if n.endswith(" Seedling") else v.get("quality")))
        elif catalog == "clothing":
            rows = json.loads((DATA / "game" / "clothing.json").read_text(encoding="utf-8"))
            entries = [(f"cloth:{k}", v["icon"], min(int(v.get("rank") or 0), 3))
                       for k, v in sorted(rows.items(), key=lambda t: int(t[0])) if v.get("recognize")]
        else:
            items = json.loads((DATA / "game" / "items.json").read_text(encoding="utf-8"))
            # квестовые двойники 48xxx нарисованы как обычные существа — пропускаем
            entries = [(n, v["icon"], v.get("quality")) for n, v in sorted(items.items())
                       if v.get("icon") and not 48000 <= v["id"] < 49000 and not (kinds and v["kind"] not in kinds)]
        for name, icon, q in entries:
            im = imread(DATA / "game" / "icons" / icon, cv2.IMREAD_UNCHANGED)
            if im is not None and im.ndim == 3 and im.shape[2] == 4:
                self.names.append(name)
                self.rgba.append(im)
                self._quality[name] = q
        self.custom = {}  # индекс -> ячейка со скриншота, подписанная пользователем
        self.sample = {}  # индекс -> id образца
        self._build()
        for sid, name in read_index().items():
            if self.takes(name) and (im := imread(CUSTOM / sid)) is not None:
                self.add_sample(sid, name, im)

    def takes(self, name):
        """Относится ли название к этой базе: одежда и остальное распознаются отдельно."""
        return name.startswith("cloth:") == (self.catalog == "clothing")

    def _build(self):
        c, f = self.COARSE, self.FINE
        self.kc, self.kf = masks(c)[1], masks(f)[1]
        cp, ct, fp, ft = [], [], [], []
        for im in self.rgba:
            for P, T in _premult(im, c * 4, self.coarse_scales):
                P = cv2.GaussianBlur(cv2.resize(P, (c, c), interpolation=cv2.INTER_AREA), (0, 0), self.BLUR)
                T = cv2.GaussianBlur(cv2.resize(T, (c, c), interpolation=cv2.INTER_AREA), (0, 0), self.BLUR)
                cp.append(P[self.kc])
                ct.append(T[self.kc])
            for P, T in _premult(im, f * 4, self.scales):
                fp.append(cv2.resize(P, (f, f), interpolation=cv2.INTER_AREA)[self.kf])
                ft.append(cv2.resize(T, (f, f), interpolation=cv2.INTER_AREA)[self.kf])
        S, kf, C = len(self.scales), int(self.kf.sum()), len(self.coarse_scales)
        self.CP = np.array(cp, np.float32).reshape(-1, C, len(cp[0]), 3)
        self.CT = np.array(ct, np.float32).reshape(-1, C, len(cp[0]), 1)
        self.FP = np.array(fp, np.float32).reshape(-1, S, kf, 3)
        self.FT = np.array(ft, np.float32).reshape(-1, S, kf, 1)
        self.qual = np.array([q if q is not None else -1 for q in (self._quality.get(n) for n in self.names)])
        if self.catalog != "clothing":
            items = json.loads((DATA / "game" / "items.json").read_text(encoding="utf-8"))
            self._flower = {n for n in self.names if (items.get(n) or {}).get("category") == "Flower Plant" or n == SEEDLING}
        self.flower = np.array([n in self._flower for n in self.names])
        self._petals = {}

    def add_sample(self, sid, name, patch):
        patch = cv2.resize(patch, (N, N), interpolation=cv2.INTER_AREA).astype(np.float32)
        i = len(self.names)
        self.custom[i], self.sample[i] = patch, sid
        self.names.append(name)
        self.rgba.append(None)
        c, f, S = self.COARSE, self.FINE, len(self.scales)
        pc = cv2.GaussianBlur(cv2.resize(patch, (c, c), interpolation=cv2.INTER_AREA), (0, 0), self.BLUR)[self.kc]
        pf = cv2.resize(patch, (f, f), interpolation=cv2.INTER_AREA)[self.kf]
        C = len(self.coarse_scales)
        self.CP = np.concatenate([self.CP, np.repeat(pc[None, None], C, 1)])
        self.CT = np.concatenate([self.CT, np.zeros((1, C, len(pc), 1), np.float32)])
        self.FP = np.concatenate([self.FP, np.repeat(pf[None, None], S, 1)])
        self.FT = np.concatenate([self.FT, np.zeros((1, S, len(pf), 1), np.float32)])
        q = self._quality.get(name)
        self.qual = np.append(self.qual, q if q is not None else -1)
        self.flower = np.append(self.flower, name in self._flower)

    def forget(self, sid):
        """Убрать образец из базы."""
        for i in [i for i, k in self.sample.items() if k == sid]:
            for a in ("CP", "CT", "FP", "FT", "qual", "flower"):
                setattr(self, a, np.delete(getattr(self, a), i, 0))
            del self.names[i], self.rgba[i], self.custom[i], self.sample[i]
            self.custom = {j - (j > i): v for j, v in self.custom.items()}
            self.sample = {j - (j > i): v for j, v in self.sample.items()}
            self._petals = {}

    def replaced_by(self, patch, bg, was=None):
        """Образцы, которые отменяет новый ответ на эту ячейку: [(id, название)] — снятые с неё же, и образец названия was,
        если он похож на неё больше, чем сама иконка was (значит, неверное название появилось из-за него)."""
        patch = np.asarray(patch, np.float32)
        small = cv2.resize(patch, (self.FINE, self.FINE), interpolation=cv2.INTER_AREA)[self.kf]
        out = [i for i in self.sample if np.abs(self.FP[i, 0] - small).mean() < SAME_CELL]
        mine = [i for i in self.sample if self.names[i] == was and i not in out]
        if mine:
            icon = [i for i, n in enumerate(self.names) if n == was and i not in self.sample]
            limit = min(MAX_DIST, self._fine(patch, np.float32(bg), np.array(icon)).min() if icon else MAX_DIST)
            out += [i for i, d in zip(mine, self._fine(patch, np.float32(bg), np.array(mine))) if d < limit]
        return [(self.sample[i], self.names[i]) for i in out]

    def rendered(self, idx, bg, scale):
        """Шаблон idx на фоне bg, 64×64 (для просмотра; match() его не использует)."""
        if idx in self.custom:
            return self.custom[idx]
        (P, T), = _premult(self.rgba[idx], N, (scale,))
        return P + T[..., None] * np.asarray(bg, np.float32)

    def match(self, patch, bg, top=3):
        bg = np.asarray(bg, np.float32)
        c = self.COARSE
        patch = np.asarray(patch, np.float32)
        pc = cv2.GaussianBlur(cv2.resize(patch, (c, c), interpolation=cv2.INTER_AREA), (0, 0), self.BLUR)[self.kc]
        dc = np.abs(self.CP + self.CT * bg - pc).mean(axis=(2, 3)).min(1)
        q = bg_quality(bg) if self.prior else None
        penalty = np.where((self.qual >= 0) & (self.qual != q), 1 + self.prior, 1.0) if q is not None else 1.0
        dc *= penalty
        K = min(self.K, len(dc))
        cand = np.argpartition(dc, K - 1)[:K]
        df = self._fine(patch, bg, cand)
        if q is not None:
            df *= penalty[cand]
        df = self._flower_rank(patch, bg, q, cand, df)
        out, seen = [], set()
        for i in np.argsort(df):
            n = self.names[cand[i]]
            if n not in seen:  # несколько шаблонов одного предмета — один кандидат
                seen.add(n)
                out.append((float(df[i]), n))
            if len(out) == top:
                break
        return out

    def _fine(self, patch, bg, cand):
        """Точное расстояние от ячейки до шаблонов cand."""
        f, s = self.FINE, self.SHIFT
        # сдвиги ±s пикселей сетки 32×32 (≈±6% радиуса): окна из патча с повтором края
        pf = cv2.copyMakeBorder(cv2.resize(patch, (f, f), interpolation=cv2.INTER_AREA), s, s, s, s, cv2.BORDER_REPLICATE)
        win = np.lib.stride_tricks.sliding_window_view(pf, (f, f), axis=(0, 1)).transpose(0, 1, 3, 4, 2)
        win = win.reshape(-1, f, f, 3)[:, self.kf]  # (W, k, 3)
        R = self.FP[cand] + self.FT[cand] * bg  # (K, S, k, 3)
        return np.abs(R[:, :, None] - win[None, None]).mean(axis=(-1, -2)).reshape(len(cand), -1).min(1)


    # Цветовые варианты одного вида цветка нарисованы одинаково и отличаются лишь цветом лепестков (малая доля пикселей):
    # для цветочных кандидатов фон качества — строгое условие, к расстоянию добавляется разница цвета лепестков (Lab).
    FLOWER_Q, PETAL_W = 1.0, 0.6

    def _petal(self, idx, bg):
        """(Lab лепестков шаблона, где их искать на ячейке — маска с запасом на сдвиг) или None."""
        key = (idx, tuple(int(v) // 8 for v in bg))
        if key not in self._petals:
            if idx in self.custom:
                img, fg = self.custom[idx], None
            else:
                (P, T), = _premult(self.rgba[idx], N, (0.94,))
                img, fg = P + T[..., None] * np.asarray(bg, np.float32), T < 0.5
            m = petal_mask(img, bg, fg)
            self._petals[key] = (lab_median(img, m), cv2.dilate(m.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0) \
                if m.sum() >= 12 else None
        return self._petals[key]

    def _flower_rank(self, patch, bg, q, cand, df):
        fl = self.flower[cand]
        if not fl.any():
            return df
        df = df.copy()
        if q is not None:
            df[fl & (self.qual[cand] >= 0) & (self.qual[cand] != q)] *= (1 + self.FLOWER_Q) / (1 + self.prior)
        near = fl & (df <= df.min() * 2.5 + 4)
        if near.sum() < 2:
            return df
        mine = petal_mask(patch, bg)
        col = {}
        for j in np.nonzero(near)[0]:
            t = self._petal(int(cand[j]), bg)
            if t is not None and (mine & t[1]).sum() >= 8:
                col[j] = float(np.linalg.norm((lab_median(patch, mine & t[1]) - t[0]) * (0.5, 1, 1)))
        if col:
            best = min(col.values())  # штраф — относительно лучшего по цвету: расстояния остаются сравнимы с MAX_DIST
            for j, v in col.items():
                df[j] += self.PETAL_W * (v - best)
        return df


SEEDLING = "Flower Seedling"  # общая иконка всех ростков цветов (53021_Env_3Flower_huamiao): цвет по иконке не узнать
_KEEP_PETAL = None


def petal_mask(img, bg, fg=None):
    """Пиксели лепестков: не фон, не зелёные стебли/листья, не тени; вне угла с числом."""
    global _KEEP_PETAL
    if _KEEP_PETAL is None:
        yy, xx = np.mgrid[0:N, 0:N]
        _KEEP_PETAL = masks(N)[0] & ~((yy > N * 0.62) & (xx > N * 0.62))  # без угла с числом
    hsv = cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV)
    if fg is None:
        fg = np.linalg.norm(img.astype(np.float32) - np.asarray(bg, np.float32), axis=2) > 35
    h, sat, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    green = (h >= 36) & (h <= 90) & (sat > 70)
    # цветные лепестки — насыщенные и не зелёные; белые и кремовые — очень светлые (тени на ячейке сюда не попадают)
    return fg & _KEEP_PETAL & (((sat > 70) & ~green & (v > 100)) | ((v > 215) & (sat < 70)))


def lab_median(img, m):
    lab = cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
    return np.median(lab[m], axis=0)


DIGIT_BROWN = np.array([40, 68, 90.])
R = 45
DIGIT_THR = 0.6
OUTLINE_MIN = 0.4
STRAY = 0.5                      # штраф за коричневое вокруг цифры


def load_digits():
    out = []
    for p in sorted((DATA / "digits").glob("*.png")):
        t = imread(p, cv2.IMREAD_GRAYSCALE)
        out.append((p.name[0], (t > 127).astype(np.float32)))
    return out


DIGITS = load_digits()
BORDERS = {}
for _, _t in DIGITS:
    _p = np.pad(_t, 2)
    BORDERS[id(_t)] = (cv2.dilate(_p, np.ones((5, 5), np.uint8)) > 0) & ~(cv2.dilate(_p, np.ones((3, 3), np.uint8)) > 0)


COUNT_SCALES = (0.95, 0.975, 1.0, 1.025, 1.05)  # радиус кружка известен с точностью ~±3%


def _brown(im, x, y, r):
    """Маска цвета цифр на ячейке."""
    raw = im[y - r:y + int(1.15 * r), x - r:x + int(1.15 * r)]
    return (np.linalg.norm(raw.astype(np.float32) - DIGIT_BROWN.astype(np.float32), axis=2) < 60).astype(np.float32)


def _digits(im, x, y, r, k, brown=None):
    s = R / r * k
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR
    raw = im[y - r:y + int(1.15 * r), x - r:x + int(1.15 * r)]
    c = cv2.resize(raw, None, fx=s, fy=s, interpolation=interp)
    # маска цифр на исходном разрешении и только потом масштаб: иначе смешение с обводкой съедает штрихи («8» → «»)
    brown = _brown(im, x, y, r) if brown is None else brown
    m = (cv2.resize(brown, (c.shape[1], c.shape[0]), interpolation=interp) >= 0.5).astype(np.float32)
    y0, y1, x0, x1 = int(R * 1.30), int(R * 1.84), int(R * 1.25), int(R * 2.05)
    band = m[y0:y1, x0:x1]
    hsv = cv2.cvtColor(c, cv2.COLOR_BGR2HSV)
    light = ((hsv[..., 2] > 175) & (hsv[..., 1] < 70))[y0:y1, x0:x1]
    hits = []
    for d, t in DIGITS:
        if t.shape[0] > band.shape[0] or t.shape[1] > band.shape[1]:
            continue
        res = cv2.matchTemplate(band, t, cv2.TM_CCOEFF_NORMED)
        for py, px in zip(*np.where(res > DIGIT_THR)):
            th, tw = t.shape
            if px < 2 or py < 2 or py + th + 2 > band.shape[0] or px + tw + 2 > band.shape[1]:
                continue
            border = BORDERS[id(t)]
            if light[py - 2:py + th + 2, px - 2:px + tw + 2][border].mean() < OUTLINE_MIN:
                continue
            # вокруг цифры коричневого быть не должно: иначе это часть соседней или край более широкой («1» в «0»)
            stray = m[y0 + py - 2:y0 + py + th + 2, x0 + px - 2:x0 + px + tw + 2][border].mean()
            hits.append((float(res[py, px]) - STRAY * float(stray), int(px), int(py), tw, d))
    hits.sort(reverse=True)
    picked = []
    for sc, px, py, w, d in hits:
        if all(abs(px - q[1]) > 0.8 * w for q in picked):
            picked.append((sc, px, py, w, d))
    return picked


def count_score(im, x, y, r, k):
    """Насколько хорошо цифры ложатся на шаблоны при масштабе k (0 — цифр нет)."""
    return sum(h[0] for h in _digits(im, x, y, r, k))


def read_count(im, x, y, r, scales=COUNT_SCALES):
    """Число в правом нижнем углу кружка; нет числа — 1."""
    brown = _brown(im, x, y, r)
    picked = max((_digits(im, x, y, r, k, brown) for k in scales), key=lambda p: sum(h[0] for h in p))
    if not picked:
        return 1
    picked.sort(key=lambda h: h[1])
    # число прижато вправо, его цифры стоят вплотную на одной строке; «цифры» в стороне — контур самой иконки
    _, px, py = picked[-1][:3]
    run = picked[-1:]
    for h in picked[-2::-1]:
        if run[0][1] - h[1] > 13 or abs(run[0][2] - h[2]) > 3:
            break
        run.insert(0, h)
    if max(h[0] for h in run) < 0.7 and (px < 12 or py < 5):
        return 1
    return int("".join(h[4] for h in run))


if __name__ == "__main__":
    import sys
    db = IconDB()
    for fn in sys.argv[1:]:
        im = imread(fn)
        for k, (x, y, r) in enumerate(find_cells(im)):
            bg = ring_color(im, x, y, r)
            res = db.match(cell_patch(im, x, y, r), bg)
            print(k, (x, y), "x", read_count(im, x, y, r), " | ".join(f"{n} {d:.1f}" for d, n in res))


# ---------- квадратные ячейки: режим строительства («Объекты», тёмные) и панель посадки («Переключение прокруткой», светлые) ----------
# Ячейки — скруглённые квадраты одного цвета в сетке/ряд. Иконка занимает долю SQ_ICON стороны ячейки, центр сдвинут на
# SQ_SHIFT; для сравнения вырезаем квадрат, в котором иконка имеет тот же масштаб, что в кружке рюкзака (IconDB не меняется).
SQ_COLORS = {"build": (75, 83, 90), "hotbar": (182, 204, 210)}  # BGR, измерено на samples/flower_build.png, flower_hotbar.png
SQ_TOL = 24.0
SQ_ICON, SQ_SHIFT = 0.88, (0.0, 0.02)


def _square_comps(im, color):
    h, w = im.shape[:2]
    d = np.linalg.norm(im.astype(np.float32) - np.float32(color), axis=2)
    m = cv2.morphologyEx((d < SQ_TOL).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, _, st, _ = cv2.connectedComponentsWithStats(m)
    lo, hi = max(24, 0.035 * min(h, w)), 0.9 * min(h, w)
    return [tuple(int(v) for v in s[:4]) for s in st[1:]
            if lo <= s[2] <= hi and 0.85 <= s[2] / s[3] <= 1.18 and s[4] >= 0.3 * s[2] * s[3]], m


def _ring_ok(m, x, y, s):
    """Доля пикселей цвета ячейки в полосе у края квадрата (углы скруглены — пропускаем)."""
    a, b = int(s * 0.06), int(s * 0.14)
    box = m[y:y + s, x:x + s]
    if box.shape != (s, s):
        return 0.0
    band = np.zeros((s, s), bool)
    band[a:b, int(s * .2):int(s * .8)] = band[s - b:s - a, int(s * .2):int(s * .8)] = True
    band[int(s * .2):int(s * .8), a:b] = band[int(s * .2):int(s * .8), s - b:s - a] = True
    return float(box[band].mean())


def find_square_cells(im):
    """→ (вид 'build'|'hotbar'|None, [{x, y, s, row, col, bg}]) — ячейки по строкам слева направо."""
    best = (None, [], None)
    for kind, color in SQ_COLORS.items():
        comps, m = _square_comps(im, color)
        if len(comps) > len(best[1]):
            best = (kind, comps, m)
    kind, comps, m = best
    if len(comps) < 2:
        return None, []
    s = int(np.median([c[2] for c in comps]))
    comps = [c for c in comps if abs(c[2] - s) < 0.12 * s and abs(c[3] - s) < 0.15 * s]
    if len(comps) < 2:
        return None, []
    xs, ys = sorted(c[0] for c in comps), sorted(c[1] for c in comps)

    def pitch(v):
        d = [b - a for a, b in zip(v, v[1:]) if b - a > 0.9 * s]
        return float(np.median([x / max(1, round(x / min(d))) for x in d])) if d else None
    px, py = pitch(xs), pitch(ys)
    if px is None or px > 1.6 * s:
        return None, []
    py = py if py and py <= 1.6 * s else px
    # сетка от самой левой/верхней ячейки с шагом px/py; ячейка засчитывается, если край квадрата — цвет ячейки
    x0, y0 = min(xs), min(ys)
    h, w = im.shape[:2]
    cols = int((w - x0 - s) // px) + 1
    rows = int((h - y0 - s) // py) + 1
    cells = []
    for r in range(rows):
        for c in range(cols):
            x, y = int(round(x0 + c * px)), int(round(y0 + r * py))
            if _ring_ok(m, x, y, s) >= 0.6:
                cells.append({"x": x, "y": y, "s": s, "row": r, "col": c})
    # сетка могла захватить соседние ячейки слева (если самая левая не нашлась как компонент) — дотягиваемся влево
    for r in range(rows):
        c = -1
        while True:
            x, y = int(round(x0 + c * px)), int(round(y0 + r * py))
            if x < 0 or _ring_ok(m, x, y, s) < 0.6:
                break
            cells.append({"x": x, "y": y, "s": s, "row": r, "col": c})
            c -= 1
    # панель посадки — один ряд (≥2 ячеек), режим строительства — сетка (≥4 ячеек)
    if len(cells) < (2 if kind == "hotbar" else 4) or (kind == "hotbar" and len({c["row"] for c in cells}) > 1):
        return None, []
    cmin = min(c["col"] for c in cells)
    for c in cells:
        c["col"] -= cmin
        c["bg"] = [float(v) for v in np.median(im[c["y"] + int(s * .08):c["y"] + int(s * .14), c["x"] + int(s * .3):c["x"] + int(s * .7)].reshape(-1, 3), 0)]
    cells.sort(key=lambda c: (c["row"], c["col"]))
    return kind, cells


def square_patch(im, c):
    """Квадрат вокруг иконки ячейки → N×N, иконка того же масштаба, что в кружке рюкзака (≈0.93 диаметра)."""
    s = c["s"]
    side = SQ_ICON * s / 0.93
    cx, cy = c["x"] + s * (0.5 + SQ_SHIFT[0]), c["y"] + s * (0.5 + SQ_SHIFT[1])
    x0, y0 = int(round(cx - side / 2)), int(round(cy - side / 2))
    k = int(round(side))
    bg = np.float32(c["bg"])
    crop = np.empty((k, k, 3), np.float32)
    crop[:] = bg
    h, w = im.shape[:2]
    a0, b0 = max(0, -y0), max(0, -x0)
    a1, b1 = min(k, h - y0), min(k, w - x0)
    crop[a0:a1, b0:b1] = im[y0 + a0:y0 + a1, x0 + b0:x0 + b1]
    # всё, что за краем ячейки (соседняя ячейка, фон панели), — цвет ячейки
    yy, xx = np.mgrid[0:k, 0:k]
    out = (xx + x0 < c["x"]) | (xx + x0 >= c["x"] + s) | (yy + y0 < c["y"]) | (yy + y0 >= c["y"] + s)
    crop[out] = bg
    return cv2.resize(crop, (N, N), interpolation=cv2.INTER_AREA)


def _digit_masks(g=(16, 11)):
    out = []
    for d, t in DIGITS:
        ys, xs = np.nonzero(t)
        t = t[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        out.append((d, cv2.resize(t, (g[1], g[0]), interpolation=cv2.INTER_AREA) > 0.5, t.shape[1] / t.shape[0]))
    return out


_SQ_DIGITS = None


def read_square_count(im, c):
    """Число в правом нижнем углу квадратной ячейки: светлые цифры на тёмной ячейке или тёмные на светлой."""
    global _SQ_DIGITS
    if _SQ_DIGITS is None:
        _SQ_DIGITS = _digit_masks()
    s = c["s"]
    x0, y0 = c["x"] + int(s * 0.45), c["y"] + int(s * 0.62)
    reg = im[y0:c["y"] + int(s * 0.97), x0:c["x"] + int(s * 0.97)].astype(np.float32)
    if reg.size == 0:
        return 1
    bg = np.float32(c["bg"])
    lum = reg.mean(2) - bg.mean()
    sat = reg.max(2) - reg.min(2)
    m = ((lum > 60) if bg.mean() < 128 else (lum < -60)) & (sat < 60)
    m = m.astype(np.uint8)
    n, lbl, st, _ = cv2.connectedComponentsWithStats(m)
    # цифры: высота ≈0.15 стороны, нижний край ≈0.86 стороны, стоят вплотную и кончаются у правого края
    comps = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        bottom = (y0 - c["y"] + y + h) / s
        if 0.11 * s <= h <= 0.20 * s and 0.82 <= bottom <= 0.99 and w <= 0.16 * s and a >= 0.2 * w * h:
            comps.append(st[i])
    comps.sort(key=lambda cc: -cc[0])
    run = []
    for cc in comps:
        if not run:
            if (x0 - c["x"] + cc[0] + cc[2]) / s < 0.74:
                break
            run.append(cc)
        elif run[-1][0] - (cc[0] + cc[2]) <= 0.05 * s and abs(cc[1] + cc[3] - run[-1][1] - run[-1][3]) <= 0.04 * s:
            run.append(cc)
    comps = run[::-1]
    digits = ""
    g = _SQ_DIGITS[0][1].shape
    for x, y, w, h, _ in comps:
        p = cv2.resize(m[y:y + h, x:x + w].astype(np.float32), (g[1], g[0]), interpolation=cv2.INTER_AREA) > 0.5
        asp = w / h
        sc = [((p & t).sum() / max(1, (p | t).sum()) - 0.5 * abs(asp - a), d) for d, t, a in _SQ_DIGITS]
        digits += max(sc)[1]
    return int(digits) if digits else 1


# ---------- какая вкладка рюкзака открыта ----------
# Выбранная кнопка на правой колонке вкладок — тёмный круг со светлым значком; значок сравниваем с шаблонами
# data/tab_glyphs/<вкладка>.png. От языка интерфейса не зависит. Порядок кнопок сверху вниз:
TAB_ORDER = ["food", "plants", "creatures", "clothing", "furniture", "misc"]
_GLYPHS = None


def _rail_buttons(im):
    h, w = im.shape[:2]
    x0, x1, y0, y1 = int(w * 0.92), int(w * 0.995), int(h * 0.22), int(h * 0.78)
    g = cv2.medianBlur(cv2.cvtColor(im[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY), 5)
    c = cv2.HoughCircles(g, cv2.HOUGH_GRADIENT, dp=1, minDist=h * 0.06, param1=60, param2=22,
                         minRadius=int(h * 0.025), maxRadius=int(h * 0.045))
    if c is None:
        return []
    out = []
    for x, y, r in c[0]:
        x, y, r = int(x) + x0, int(y) + y0, int(r)
        yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
        d2 = xx ** 2 + yy ** 2
        ring = (d2 >= (0.82 * r) ** 2) & (d2 <= (0.95 * r) ** 2)
        patch = cv2.cvtColor(im[y - r:y + r + 1, x - r:x + r + 1], cv2.COLOR_BGR2GRAY)
        if patch.shape != ring.shape:
            continue
        bgv = float(np.median(patch[ring]))  # у выбранной кнопки фон тёмный (~74), у остальных светлый (~205)
        out.append({"x": x, "y": y, "r": r, "ring": bgv, "dark": bgv < 128})
    xs = np.median([b["x"] for b in out]) if out else 0
    return sorted([b for b in out if abs(b["x"] - xs) < h * 0.02], key=lambda b: b["y"])


def _glyph(im, b, g=32):
    x, y, r = b["x"], b["y"], b["r"]
    patch = cv2.cvtColor(im[y - r:y + r, x - r:x + r], cv2.COLOR_BGR2GRAY)
    yy, xx = np.mgrid[0:2 * r, 0:2 * r]
    inside = (xx - r) ** 2 + (yy - r) ** 2 <= (0.78 * r) ** 2
    m = ((np.abs(patch.astype(np.float32) - b["ring"]) > 60) & inside).astype(np.float32)
    return cv2.resize(m, (g, g), interpolation=cv2.INTER_AREA)


def detect_tab(im):
    """'food' | 'plants' | 'creatures' | 'clothing' | 'furniture' | 'misc' | None (колонки вкладок не видно)."""
    bs = _rail_buttons(im)
    dark = [b for b in bs if b["dark"]]
    if len(dark) != 1:
        return None
    by_index = TAB_ORDER[bs.index(dark[0])] if len(bs) == len(TAB_ORDER) else None
    return _tab_of(im, dark[0]) or by_index


def _tab_of(im, b, least=0.6):
    """Вкладка по значку на выбранной кнопке или None."""
    global _GLYPHS
    if _GLYPHS is None:
        _GLYPHS = {p.stem: imread(p, cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
                   for p in sorted((DATA / "tab_glyphs").glob("*.png"))}
    x, y, r = b["x"], b["y"], b["r"]
    if not _GLYPHS or min(x, y) < r or x + r > im.shape[1] or y + r > im.shape[0]:
        return None
    g = _glyph(im, b)
    sc = {k: float(1 - np.abs(g - t).mean() / max(1e-6, (g.mean() + t.mean()) / 2) / 2) for k, t in _GLYPHS.items()}
    best = max(sc, key=sc.get)
    return best if sc[best] > least else None


# ---------- рюкзак в любом месте кадра ----------
# Обрезанный снимок, два монитора, игра в окне. Панель рюкзака в игре жёсткая: шесть кнопок вкладок стоят столбцом с
# постоянным шагом, сетка ячеек — на постоянном расстоянии от них. По столбцу кнопок (а если его не видно — по решётке
# ячеек) восстанавливаем кадр игры 16:9 и дальше работаем с ним как с обычным снимком. Размеры — в долях высоты этого кадра.
RAIL_X, RAIL_Y, RAIL_STEP = 1909 / 1125, 335 / 1125, 90.6 / 1125  # центр верхней кнопки и шаг
RAIL_R = 2.66                                      # шаг кнопок в радиусах обычной (не выбранной) кнопки
GRID = (1391 / 1125, 109 / 1125, 1836 / 1125, 955 / 1125)  # полностью видимые ячейки: слева, сверху, справа, снизу
CELL_R, CELL_STEP = 45 / 1125, 2.40                # радиус ячейки и шаг сетки в радиусах
BUTTON_BGR = (183.0, 205.0, 211.0)                 # фон остальных кнопок на обычном снимке


def _circles(gray, lo, hi, gap, votes):
    c = cv2.HoughCircles(gray, cv2.HOUGH_GRADIENT, dp=1, minDist=gap, param1=70, param2=votes, minRadius=int(lo), maxRadius=int(np.ceil(hi)))
    return [] if c is None else [tuple(float(v) for v in q) for q in c[0]]


def _is_tab(c):
    """Цвет кольца похож на выбранную вкладку, обычную или осветлённую записью HDR."""
    return 60 <= c[2] <= 235 and np.abs(c / c[2] - np.array(TAB_BGR) / TAB_BGR[2]).max() < 0.07


def _rail(im, circles):
    """Столбец кнопок вкладок среди кругов [(x, y, r)] → (x, y верхней кнопки, шаг, вкладка) или None."""
    best = None
    for a in circles:
        ca = ring_color(im, *a)
        if not _is_tab(ca):
            continue
        r = a[2] / 1.13  # выбранная кнопка крупнее остальных
        step0 = r * RAIL_R
        mates = []
        for b in circles:
            k = round((b[1] - a[1]) / step0)
            if not 1 <= abs(k) <= 5 or abs(b[0] - a[0]) > 0.35 * r or abs(b[1] - a[1] - k * step0) > 0.12 * step0 * abs(k) ** 0.5 \
                    or not 0.82 < b[2] / r < 1.2:
                continue
            cb = ring_color(im, *b)
            if cb[2] > ca[2] + 10 and np.abs(cb / cb[2] - np.array(BUTTON_BGR) / BUTTON_BGR[2]).max() < 0.09:
                mates.append((k, b, cb[2]))
        tab = _tab_of(im, {"x": int(round(a[0])), "y": int(round(a[1])), "r": int(round(a[2])), "ring": _gray(ca)}, 0.55)
        if tab:
            mates = [m for m in mates if 0 <= TAB_ORDER.index(tab) + m[0] <= 5]  # выше — кнопка «закрыть», ниже — поиск
        if mates:
            v = np.median([m[2] for m in mates])
            mates = [m for m in mates if abs(m[2] - v) < 9]
        if len({m[0] for m in mates}) < 3 or (best and len(mates) <= best[0]):
            continue
        ks, ys = np.array([0] + [m[0] for m in mates]), np.array([a[1]] + [m[1][1] for m in mates])
        step, y = np.polyfit(ks, ys, 1)
        if np.abs(ks * step + y - ys).max() > 0.05 * step:
            continue
        x = float(np.median([a[0]] + [m[1][0] for m in mates]))
        i = TAB_ORDER.index(tab) if tab else -min(ks) if max(ks) - min(ks) == 5 else None
        if i is None:
            continue
        best = (len(mates), x, float(y - i * step), float(step), TAB_ORDER[i])
    return best and best[1:]


def _gray(c):
    return float(c @ (0.114, 0.587, 0.299))


def _lattice(circles):
    """Самая большая решётка с шагом рюкзака среди кругов: столбцы чуть изогнуты, поэтому соседей ищем от круга к кругу."""
    best, left = [], set(range(len(circles)))
    while left:
        todo, got = [left.pop()], []
        while todo:
            i = todo.pop()
            got.append(i)
            x, y, r = circles[i]
            for j in list(left):
                dx, dy, k = circles[j][0] - x, circles[j][1] - y, CELL_STEP * r
                if abs(circles[j][2] - r) < 0.12 * r and min(np.hypot(dx - sx * k, dy - sy * k) for sx, sy in ((1, 0), (-1, 0), (0, 1), (0, -1))) < 0.4 * r:
                    left.discard(j)
                    todo.append(j)
        if len(got) > len(best):
            best = got
    return [circles[i] for i in best]


def _looks_like_bag(im, cells):
    """Цвета как в рюкзаке: фон ячеек — одного из качеств, между ними панель. Без кнопок вкладок это единственная защита от
    посторонних кружков (снимок самой программы), а осветлённый снимок без них всё равно не восстановить."""
    px = [im[int(np.clip(y + dy * r, 0, im.shape[0] - 1)), int(np.clip(x + dx * r, 0, im.shape[1] - 1))]
          for x, y, r in cells for dx, dy in ((-1.2, 0), (1.2, 0), (0, -1.2), (0, 1.2))]
    known = [min(np.abs(ring_color(im, *c) - q).max() for q in QUALITY_BG.values()) < 16 for c in cells]
    return np.mean(np.abs(np.array(px, float) - PANEL_BGR).max(1) < 14) > 0.6 and np.mean(known) > 0.8


def game_view(im, x0, y0, H):
    """Кадр игры высотой H с левым верхним углом (x0, y0) из снимка → (кадр, видимая часть снимка в нём)."""
    h, w = im.shape[:2]
    x0, y0, W, H = int(round(x0)), int(round(y0)), int(round(H * 16 / 9)), int(round(H))
    a, b, c, d = max(0, x0), max(0, y0), min(w, x0 + W), min(h, y0 + H)
    out = np.full((H, W, 3), 60, np.uint8)
    seen = (a - x0, b - y0, c - x0, d - y0)
    out[seen[1]:seen[3], seen[0]:seen[2]] = im[b:d, a:c]
    return out, seen


def _search(im):
    """Уменьшенный снимок, его серая копия, масштаб и предполагаемые высоты кадра игры на нём."""
    h = im.shape[0]
    k = min(1.0, 1125 / h)
    g = im if k == 1 else cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    # кадр игры той же высоты, что снимок; меньше (рядом монитор крупнее, игра в окне); больше (срезан верх или низ)
    return g, cv2.medianBlur(cv2.cvtColor(g, cv2.COLOR_BGR2GRAY), 5), k, [H for s in (1.0, 0.64, 1.6) if (H := h * k * s) >= 420]


def frame_by_rail(im):
    """Кадр игры по столбцу кнопок вкладок: (x0, y0, высота, вкладка) или None."""
    g, gray, k, heights = _search(im)
    pale = []
    for H in heights:
        circles = _circles(gray, 0.024 * H, 0.046 * H, 0.05 * H, 20)
        if rail := _rail(g, circles):
            return _rail_frame(rail, 1 / k)
        pale += [c for c in circles if _is_tab(q := ring_color(g, *c)) and q[2] >= TAB_LIGHT]
    # осветлённый снимок: остальные кнопки слились с панелью. Берём кадр примерно по выбранной, возвращаем цвета и ищем снова
    for x, y, r in pale[:6]:
        tab = _tab_of(g, {"x": int(round(x)), "y": int(round(y)), "r": int(round(r)), "ring": _gray(ring_color(g, x, y, r))})
        if not tab:
            continue
        H = r / 1.13 * RAIL_R / RAIL_STEP
        x0, y0 = int(round(x - RAIL_X * H)), int(round(y - (RAIL_Y + TAB_ORDER.index(tab) * RAIL_STEP) * H))
        view, restored = restore(game_view(g, x0, y0, H)[0])
        if restored and (rail := _rail(view, [(b["x"], b["y"], b["r"]) for b in _rail_buttons(view)])):
            x1, y1, H, tab = _rail_frame(rail)
            return (x0 + x1) / k, (y0 + y1) / k, H / k, tab
    return None


def _rail_frame(rail, k=1.0):
    x, y, step, tab = rail
    H = step / RAIL_STEP
    return (x - RAIL_X * H) * k, (y - RAIL_Y * H) * k, H * k, tab


def frame_by_grid(im):
    """Кадр игры по решётке ячеек, когда вкладок не видно: (x0, y0, высота) или None. Какие это столбцы, неизвестно,
    поэтому решётка просто ставится посередине места сетки."""
    g, gray, k, heights = _search(im)
    for H in heights:
        cells = _lattice(_circles(gray, 0.031 * H, 0.053 * H, 0.08 * H, 30))
        if len(cells) >= 6 and _looks_like_bag(g, cells):
            xs, y = [c[0] for c in cells], min(c[1] for c in cells)
            H = float(np.median([c[2] for c in cells])) / CELL_R
            return ((min(xs) + max(xs)) / 2 - (GRID[0] + GRID[2]) / 2 * H) / k, min(0.0, y - (GRID[1] + CELL_R) * H) / k, H / k
    return None


class Bag:
    """Рюкзак на снимке: im — кадр игры (цвета возвращены, если снимок осветлён), tab — вкладка, cells — ячейки [(x, y, r)],
    partial — видно не всё: часть сетки за краем снимка либо не видно, какая вкладка открыта."""

    def __init__(self, im, restored=False, tab=None, cells=(), partial=False):
        self.im, self.restored, self.tab, self.cells, self.partial = im, restored, tab, list(cells), partial


def fills_screen(im):
    """Игра во весь снимок: колонка вкладок на обычном месте, и сетка целиком попадает в полосу поиска find_cells."""
    h, w = im.shape[:2]
    rail = _rail(im, [(b["x"], b["y"], b["r"]) for b in _rail_buttons(im)])
    if not rail:
        return False
    x0, y0, H, _ = _rail_frame(rail)
    return (0.8 < H / h < 1.2 and x0 + GRID[0] * H >= PANEL_X * w and x0 + GRID[2] * H <= 0.94 * w
            and y0 + GRID[1] * H >= 0 and y0 + GRID[3] * H <= h)


def open_bag(im):
    """Снимок → Bag. Обычный полный снимок идёт прежним путём без лишней работы; иначе сначала ищем кадр игры."""
    full, restored = restore(im)
    f = None
    if not fills_screen(full) and not (f := frame_by_rail(im)):
        # кнопки вкладок частью закрыты, но выбранная на своём месте — это всё ещё обычный снимок
        dark = [b for b in _rail_buttons(full) if b["dark"]]
        if (len(dark) != 1 or not _is_tab(ring_color(full, dark[0]["x"], dark[0]["y"], dark[0]["r"])) or not detect_tab(full)) \
                and not (f := frame_by_grid(im)):
            return Bag(im)
    if not f:
        return Bag(full, restored, detect_tab(full), find_cells(full, restored))
    x0, y0, H, tab = (*f, None)[:4]
    view, (a, b, c, d) = game_view(im, x0, y0, H)
    view, restored = restore(view)
    cells = [(x, y, r) for x, y, r in find_cells(view, restored) if x - r >= a and x + r <= c and y - r >= b and y + r <= d]
    whole = tab and a <= GRID[0] * H and b <= GRID[1] * H and c >= GRID[2] * H and d >= GRID[3] * H
    return Bag(view, restored, tab, cells, not whole)
