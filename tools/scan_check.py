"""Проверка рабочего распознавания (recognize.py + petit_cook.scan_bag) на samples/ и искажённых кадрах из них.

OMP_NUM_THREADS=2 nice .venv/bin/python tools/scan_check.py [--video] [картинка или папка ...]
Обрезка, два монитора, игра в окне, осветлённая запись HDR, почти пустые вкладки, посторонние картинки, время.
Дополнительные картинки и папки считаются посторонними: рюкзак на них находиться не должен.
--video: ещё и ролики, собранные из samples (целый экран и два монитора). samples/gt.json — верные названия и количества.
"""
import os

os.environ.setdefault("OMP_NUM_THREADS", "2")

import json  # noqa: E402
import sys  # noqa: E402
import tempfile  # noqa: E402
import time  # noqa: E402
from collections import Counter  # noqa: E402
from pathlib import Path  # noqa: E402

import cv2  # noqa: E402
import numpy as np  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import petit_cook as pc  # noqa: E402
import recognize as R  # noqa: E402

cv2.setNumThreads(2)
GT = json.loads((ROOT / "samples" / "gt.json").read_text(encoding="utf-8"))
TABS = {"creatures": "creatures", "crops": "plants", "clothing": "clothing", "flower_inventory": "plants"}
IM = {f: R.imread(ROOT / "samples" / f"{f}.png") for f in TABS}
LIMIT = 1.2  # секунд на снимок
fails, slow = [], []


def check(ok, what):
    if not ok:
        fails.append(what)
    print("  ✓" if ok else "  ✗", what, flush=True)


def scan(im):
    t = time.perf_counter()
    bag, cells = pc.scan_bag(im, DB, lambda: CLOTH)
    slow.append(time.perf_counter() - t)
    return bag, cells


def names(cells):
    # увядшие ростки всех овощей нарисованы одной картинкой, их вид не различить
    return Counter(("Withered Plant" if c["name"].startswith("Withered ") else c["name"], c["count"]) for c in cells)


def lighten(im, tab):
    """Обратное к recognize.restore: снимок, каким он выходит в записи HDR с фоном выбранной вкладки tab."""
    keys = sorted(R.TONES)
    hi = next(k for k in keys if k >= tab)
    lo = max(k for k in keys if k <= tab)
    w = (tab - lo) / (hi - lo) if hi > lo else 0
    curve = (1 - w) * np.array(R.TONES[lo], float) + w * np.array(R.TONES[hi], float)
    m = np.maximum(im.max(2).astype(np.float32), 1)
    gain = np.interp(m, R.TONE_TO, curve) / m
    return np.clip(im * gain[..., None], 0, 255).astype(np.uint8)


def almost_empty(f, n):
    """Вкладка, где осталось n первых предметов: остальные ячейки закрыты пустыми с вкладки «Одежда»."""
    im, src, k = IM[f].copy(), IM["clothing"], 54
    empty = [(1437, 692), (1545, 692), (1654, 694), (1764, 695)]
    grid = GT["creatures"]
    for i, (x, y, *_) in enumerate(grid):
        if i >= n:
            ex, ey = empty[i % 4]
            im[y - k:y + k, x - k:x + k] = src[ey - k:ey + k, ex - k:ex + k]
    im[960:1005, 1390:1840] = src[960:1005, 1390:1840]
    return im


def side(im, other, left=True, top=0):
    """Два монитора рядом: im и серый размером other (ш, в); top — на сколько ниже стоит монитор с игрой."""
    H = max(im.shape[0] + top, other[1])
    a = np.zeros((H, im.shape[1], 3), np.uint8)
    a[top:top + im.shape[0]] = im
    b = np.full((H, other[0], 3), 60, np.uint8)
    return np.hstack([a, b] if left else [b, a])


def shifted(im):
    """(название, снимок, видна ли вся сетка)."""
    h, w = im.shape[:2]
    hd = cv2.resize(im, (1920, 1080), interpolation=cv2.INTER_AREA)
    for p in (5, 20, 30, 40, 50, 60):
        yield f"слева срезано {p}%", im[:, w * p // 100:], True
    yield "слева срезано 75%", im[:, w * 3 // 4:], False
    yield "сверху срезано 30%", im[int(h * .3):], False
    yield "снизу срезано 20%", im[:int(h * .8)], False
    yield "только сетка", im[int(h * .08):int(h * .86), int(w * .68):int(w * .92)], False
    yield "справа срезаны вкладки", im[:, int(w * .2):int(w * .925)], False
    yield "два монитора, игра слева", side(im, (w, h)), True
    yield "два монитора, игра справа", side(im, (w, h), False), True
    yield "справа портретный монитор", side(im, (1080, 1920), True, 400), True
    yield "1080p рядом с 4K", side(hd, (3840, 2160), True, 1080), True
    yield "мониторы один над другим", np.vstack([np.full_like(im, 60), im]), True
    yield "игра 1080p в окне", cv2.copyMakeBorder(hd, 180, 180, 320, 320, cv2.BORDER_CONSTANT, value=(90, 60, 40)), True


def widths():
    print("полный кадр разной ширины")
    for W in (1920, 2000, 2560, 3840):
        ok = n = extra = wrong = 0
        for f, gt in GT.items():
            im = IM[f] if W == 2000 else cv2.resize(IM[f], (W, W * 9 // 16), interpolation=cv2.INTER_AREA if W < 2000 else cv2.INTER_CUBIC)
            bag, cells = scan(im)
            check(bag.tab == TABS[f] and not bag.partial, f"{W} {f}: вкладка {bag.tab}, видно всё")
            for x, y, r, name, count in gt:
                k, n = W / 2000, n + 1
                c = min(cells, key=lambda c: abs(c["box"][0] - x * k) + abs(c["box"][1] - y * k))
                ok += abs(c["box"][0] - x * k) + abs(c["box"][1] - y * k) < r * k / 2 and c["name"] == name and c["count"] == count
                wrong += c["sure"] and c["name"] != name
            extra += len(cells) - len(gt)
        check(ok == n and not extra and not wrong, f"{W}: верно {ok}/{n}, лишних {extra}, уверенных ошибок {wrong}")


def frames():
    for f, im in IM.items():
        print("сдвинутый кадр:", f)
        base = {k: names(scan(x)[1]) for k, x in (("", im), ("1080p", cv2.resize(im, (1920, 1080), interpolation=cv2.INTER_AREA)))}
        for what, x, whole in shifted(im):
            bag, cells = scan(x)
            full = base["1080p" if "1080p" in what else ""]
            got = names(cells)
            # одна ошибка допустима: на flower_inventory цвет бутона протеи читается то так, то иначе от сдвига рамки на пиксель
            good = bag.tab == TABS[f] and bag.partial != whole and sum((got & full).values()) >= sum(got.values()) - 1
            check(good and (sum(got.values()) == sum(full.values()) if whole else cells),
                  f"{what}: {bag.tab}, ячеек {len(cells)}/{sum(full.values())}, совпало {sum((got & full).values())}, видно не всё: {bag.partial}")


def hdr():
    print("осветлённая запись HDR")
    for f in ("creatures", "crops"):
        full = names(scan(IM[f])[1])
        for tab in (120, 142, 181):
            light = lighten(IM[f], tab)
            old = names(pc.scan_image(*(lambda im, r: (im, DB, False, r))(*R.restore(light))))
            for what, x in (("целиком", light), ("слева срезано 40%", light[:, 800:]), ("два монитора", side(light, (2000, 1125)))):
                bag, cells = scan(x)
                same, was = sum((names(cells) & full).values()), sum((old & full).values())
                check(bag.tab == TABS[f] and bag.restored and same >= was - 1, f"{f} {tab} {what}: {bag.tab}, верно {same}/32 (прежний путь на целом {was})")


def few():
    print("почти пустые вкладки")
    for f in IM:
        for n in (0, 1, 2, 3, 5):
            im = almost_empty(f, n)
            want = names(pc.scan_image(im, CLOTH if f == "clothing" else DB, f == "clothing"))
            for what, x in (("целиком", im), ("слева срезано 40%", im[:, 800:]), ("два монитора", side(im, (2560, 1440))), ("HDR", lighten(im, 142))):
                bag, cells = scan(x)
                got = names(cells)
                check(bag.tab == TABS[f] and not bag.partial and len(cells) == n and sum((got & want).values()) >= n - (what == "HDR"),
                      f"{f}, предметов {n}, {what}: {bag.tab}, найдено {len(cells)}")


def foreign(extra):
    print("посторонние картинки")
    rng = np.random.default_rng(1)
    pics = {"шум": rng.integers(0, 255, (1080, 1920, 3), np.uint8), "чёрный экран": np.zeros((1080, 1920, 3), np.uint8),
            "игра без рюкзака": IM["creatures"][:, :1330], "режим строительства": R.imread(ROOT / "samples" / "flower_build.png"),
            "панель посадки": R.imread(ROOT / "samples" / "flower_hotbar.png")}
    files = [p for a in [ROOT / "docs", *map(Path, extra)] for p in ([a] if a.is_file() else sorted(a.rglob("*.png")))]
    pics.update({str(p): im for p in files if (im := R.imread(p)) is not None and min(im.shape[:2]) >= 64})
    hit = [n for n, im in pics.items() if scan(im)[1]]
    check(not hit, f"картинок {len(pics)}, рюкзак найден на {len(hit)} {hit}")


def samples():
    """Запомненные названия: замена, удаление, битый index.json, чтение старых. Всё во временной папке."""
    import app
    print("запомненные названия")
    saved, clean = R.CUSTOM, app.DB
    with tempfile.TemporaryDirectory() as d:
        R.CUSTOM = app.CUSTOM = Path(d) / "custom_icons"
        app.DB = db = R.IconDB()
        im = IM["creatures"]
        x, y, r, right, _ = GT["creatures"][0]
        patch, bg = R.cell_patch(im, x, y, r), R.ring_color(im, x, y, r)
        ask = lambda b, p=patch: (lambda c: (c["name"], c["sure"]))(pc.classify(b, p, bg))
        size = len(db.names)
        a = app.teach({"name": "Fire Eel", "patch": app.png64(patch)})
        check(ask(db) == ("Fire Eel", True), f"неверный ответ запомнен: {ask(db)}")
        b = app.teach({"name": right, "patch": app.png64(patch)})
        check(ask(db) == (right, True) and [g["name"] for g in b["gone"]] == ["Fire Eel"] and len(db.names) == size + 1, f"новый ответ заменил прежний: {ask(db)}")
        check(ask(R.IconDB()) == (right, True) and len(R.read_index()) == 1, "после перезапуска то же самое")
        # неверный образец снят с другого кадра этой же ячейки, программа из-за него уверенно ошибается
        app.unteach({"id": b["id"]})
        hd = cv2.resize(im, (1920, 1080), interpolation=cv2.INTER_AREA)
        hx, hy, hr = R.find_cells(hd)[0]
        app.teach({"name": "Fire Eel", "patch": app.png64(R.cell_patch(hd, hx, hy, hr))})
        was = ask(db)
        c = app.teach({"name": right, "patch": app.png64(patch), "was": was[0]})
        check(was[0] == "Fire Eel" and ask(db) == (right, True) and [g["name"] for g in c["gone"]] == ["Fire Eel"], f"исправление {was} убирает образец, из-за которого была ошибка")
        got = app.unteach({"id": c["id"]})
        check(got["ok"] and got["name"] == right and got["patch"] and not R.read_index() and len(db.names) == size and not app.unteach({"id": c["id"]})["ok"],
              "удаление по id; повторное ничего не ломает")
        # старые имена файлов читаются, после удаления новые их не перезаписывают
        R.imwrite(R.CUSTOM / "0000.png", patch.astype(np.uint8))
        R.write_index({"0000.png": right, "0001.png": "нет файла"})
        app.DB = R.IconDB()
        n = app.teach({"name": "Fire Eel", "patch": app.png64(R.cell_patch(im, *GT["creatures"][5][:3]))})["id"]
        check(len(app.DB.sample) == 2 and n != "0000.png" and [t["name"] for t in app.taught("ru")["items"]] == ["Fire Eel", right], "старый образец читается, список готов")
        (R.CUSTOM / "index.json").write_text('{"0000.png": "Silver', encoding="utf-8")
        app.DB = R.IconDB()
        check(not app.DB.sample and (R.CUSTOM / "index.json.bad").is_file() and app.teach({"name": right, "patch": app.png64(patch)})["ok"], "битый index.json отложен, запоминание работает")
    R.CUSTOM = app.CUSTOM = saved
    app.DB = clean


def record():
    import video
    print("запись экрана")

    def film(path, wide):
        out = None
        for f in ("creatures", "crops", "clothing"):
            im = cv2.resize(IM[f], (1920, 1080), interpolation=cv2.INTER_AREA)
            # до рюкзака — игра, затем вкладка
            for x in (cv2.resize(IM["flower_build"], (1920, 1080)), im) if f == "creatures" else (im,):
                x = side(x, (1920, 1080), False) if wide else x
                out = out or cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 30, x.shape[1::-1])
                for _ in range(20):
                    out.write(x)
        out.release()
    IM["flower_build"] = R.imread(ROOT / "samples" / "flower_build.png")
    with tempfile.TemporaryDirectory() as d:
        for what, wide in (("целый экран", False), ("два монитора", True)):
            film(Path(d) / "x.mp4", wide)
            t = time.perf_counter()
            *_, st = video.read_pages(Path(d) / "x.mp4")
            scale = video.digit_scale(st.pages) if st.pages else 1
            got = [(p.tab, video.recognize_page(p, CLOTH if p.tab == "clothing" else DB, scale)) for p in st.pages]
            right = {f: sum((names(c) & Counter((n, k) for *_, n, k in GT[f])).values()) for f in GT for tab, c in got if tab == TABS[f]}
            check([(t, len(c)) for t, c in got] == [("creatures", 32), ("plants", 32), ("clothing", 18)] and min(right.values(), default=0) >= 30,
                  f"{what}: {[(t, len(c)) for t, c in got]}, верно {right}, {time.perf_counter() - t:.1f} с")


if __name__ == "__main__":
    DB, CLOTH = R.IconDB(), R.IconDB(catalog="clothing")
    args = [a for a in sys.argv[1:] if a != "--video"]
    widths()
    frames()
    hdr()
    few()
    check(max(slow) < LIMIT, f"снимок не дольше {LIMIT} с: в среднем {np.mean(slow):.2f}, дольше всего {max(slow):.2f}")
    foreign(args)
    samples()
    if "--video" in sys.argv:
        record()
    print("ошибок:", len(fails), *fails, sep="\n  ")
    sys.exit(bool(fails))
