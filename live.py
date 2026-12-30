"""Живые цены рынка и товары лавок Гленна на других планетах: открытый API Miracle Parade (miracleparade.com, без ключа).

Выключено, пока игрок не включит в «Настройках» (home.settings()["prices"]). Наружу уходят только сервер игры и, если игрок
открыл карточку вещи, её номер. Ответы держим в памяти: звёздные коды публикуют люди, на диск и в журнал их не пишем."""
import datetime
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import crops

API = "https://api.miracleparade.com/v1/market/"
AGENT = "petit-helper (+https://github.com/loneywork/petit-helper)"
SERVERS = ("america", "europe", "asia", "tw")
TTL, RETRY, SHOW = 300, 60, 5  # свежесть ответа и пауза после ошибки, с; сколько планет показываем
_SEED = {c["en"].removesuffix(" Seeds").lower(): c["seed"] for c in crops.C["crops"]}
_cache, _lock = {}, threading.Lock()


def _ms(s):
    try:
        return int(datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000)
    except (AttributeError, ValueError):
        return None


def _get(path, **q):
    """Ответ API из памяти или из сети; при ошибке — None, и минуту больше не спрашиваем."""
    url = API + path + "?" + urllib.parse.urlencode(q)
    with _lock:   # второе окно ждёт тот же запрос, а не шлёт свой
        t, data, wait = _cache.get(url, (0, None, 0))
        if time.time() - t < wait:
            return data
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=8) as r:
                data, wait = json.loads(r.read(4 << 20)), TTL
        except (OSError, ValueError) as e:
            after = getattr(e, "headers", None) and e.headers.get("Retry-After") or ""
            data, wait = None, max(RETRY, int(after)) if after.isdigit() else RETRY
        if len(_cache) > 60:
            _cache.clear()
        _cache[url] = (time.time(), data, wait)
        return data


def _offers(rows, now):
    """Планеты, которые ещё открыты: код, цена, остаток."""
    out = []
    for o in rows or []:
        code, price, until = str(o.get("starCode") or ""), o.get("price"), _ms(o.get("until"))
        if re.fullmatch(r"[A-Z]{2,4}-[A-Z0-9]{4,12}", code) and isinstance(price, (int, float)) and (until is None or until > now):
            out.append({"code": code, "price": price})
    return out[:SHOW]


def board(server):
    """{crops: {семя: {best, planets, offers}}, shop: {номер вещи: {price, planets}}, until, shop_until, checked} или {error}."""
    if server not in SERVERS:
        return {"error": "server"}
    d = _get("board", server=server, shopLimit=1000, langs="eng")
    if not isinstance(d, dict):
        return {"error": "net"}
    now, out = time.time() * 1000, {"crops": {}, "shop": {}}
    p = d.get("partner") or {}
    out.update(until=_ms(d.get("cropsUntil")), shop_until=_ms(d.get("shopUntil")), checked=_ms(p.get("cropsCheckedAt")) or _ms(d.get("now")))
    if not out["until"] or out["until"] > now:   # цены сменились, а новых ещё нет — старые не показываем
        for c in d.get("crops") or []:
            seed = _SEED.get(str((c.get("name") or {}).get("eng", "")).lower())
            if seed and isinstance(c.get("best"), (int, float)):
                out["crops"][seed] = {"best": c["best"], "planets": c.get("planets") or 0, "offers": _offers(c.get("offers"), now)}
    if not out["shop_until"] or out["shop_until"] > now:
        for x in d.get("shop") or []:
            m = re.fullmatch(r"[a-z_]+\.(\d+)", str(x.get("id")))
            if m and x.get("planets"):
                out["shop"][m[1]] = {"id": x["id"], "price": x.get("best") or x.get("price"), "planets": x["planets"]}
    return out


def item(server, num):
    """Планеты, где вещь с этим номером сегодня есть у Гленна."""
    b = board(server)
    x = b.get("shop", {}).get(str(num))
    if not x:
        return {"offers": [], **({"error": b["error"]} if "error" in b else {})}
    d = _get("offers", server=server, item=x["id"], limit=20)
    if not isinstance(d, dict):
        return {"offers": [], "error": "net"}
    return {"offers": _offers(d.get("offers"), time.time() * 1000), "planets": x["planets"], "price": x["price"]}
