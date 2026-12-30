"""Раздел «Овощи» (вкладка «Сад»): data/game/crops.json на языке интерфейса. Механика и что в ней выведено —
research/crops/REPORT.md, модель — tools/pipeline/crop_model.py."""
import datetime
import json
from pathlib import Path

import i18n
from gametime import server_now

ROOT = Path(__file__).parent
C = json.loads((ROOT / "data" / "game" / "crops.json").read_text(encoding="utf-8"))
TIERS = ("small", "normal", "alien", "giant", "king")
KIND_ORDER = {"flower": 0, "bush": 1, "tree": 2, "crop": 3}
MARKET_SEEDS = {c["seed"] for c in C["crops"] if c["market"]}
_CACHE = {}


def market_now(server=None, now=None):
    """Рынок в этот момент (для «Разбора»): что он берёт, почём и до какого времени.
    items — EN-имя урожая любого грейда → {seed, grade, price: [от, до], base}; лимит limit — на культуру (seed) в день на своей
    планете, friend_limit — на чужой. Гленн покупает и их, по обычной цене base: так ответил игрок 30.12.2026, хотя текст игры (TextMap 493905493) говорит обратное.
    fresh_from — урожай, собранный раньше, рынок берёт за stale_percent % цены. Время from/until/next_price — по серверу.
    Нет периода в таблице — None."""
    M = C["rules"]["market"]
    t = server_now(now, server)
    stamp = t.strftime("%Y-%m-%d %H:%M:%S")
    w = next((w for w in M["schedule"] if w["from"] <= stamp <= w["to"]), None)
    if not w:
        return None
    seeds = [s for g in w["groups"] for s in g["seeds"]]
    items = {}
    for c in C["crops"]:
        if c["seed"] in seeds:
            for k, x in [(k, c["tiers"][k]) for k in TIERS] + [("radiant", r) for r in c["radiant"]]:
                if x.get("gm"):
                    items[i18n.g("en", "n", x["item"])] = {"seed": c["seed"], "grade": k, "price": x["gm"], "base": x["sell"]}
    resets = [t.strftime("%Y-%m-%d ") + h for h in M["price_reset"].split(",")]
    tomorrow = (t + datetime.timedelta(days=1)).strftime("%Y-%m-%d ") + M["price_reset"].split(",")[0]
    return {"seeds": seeds, "items": items, "limit": M["sell_limit"], "friend_limit": M["friend_sell_limit"],
            "from": w["from"], "until": w["to"], "fresh_from": w["from"], "stale_percent": 100 - int(M["off_week_discount"]),
            "next_price": next((r for r in resets if r > stamp), tomorrow)}


def data(lang):
    if lang in _CACHE:
        return _CACHE[lang]
    n = lambda i: i18n.name_id(lang, i) if i else None  # noqa: E731
    col = lambda k: {"k": k, "name": i18n.g(lang, "fc", k) or k}  # noqa: E731
    crops = []
    for c in C["crops"]:
        get = []
        for g in c.get("seed_get") or []:
            if g[0] == "src":
                get.append(i18n.g(lang, "src", g[1]) or "")
        crops.append({
            "seed": c["seed"], "seed_name": n(c["seed"]), "seed_en": i18n.g("en", "n", c["seed"]),
            "name": n(c["tiers"]["normal"]["item"]), "group": c["group"], "stages": c["stages"], "harvests": c["harvests"],
            "cycle": c["cycle_days"], "cycle_fast": c["cycle_days_fast"], "unlock": c["unlock_level"],
            "shop": (c["seed_shop"][0]["page"] if c["seed_shop"] else None), "get": [x for x in get if x],
            "market": c["market"], "own": [col(k) for k in c["own_colors"]],
            "tiers": [{"k": t, "item": c["tiers"][t]["item"], "name": n(c["tiers"][t]["item"]), "sell": c["tiers"][t]["sell"],
                       "gm": c["tiers"][t]["gm"], "multi": c["tiers"][t]["multi"]} for t in TIERS],
            "radiant": [{"item": r["item"], "name": n(r["item"]), "kind": r["kind"], "colors": [col(k) for k in r["colors"]],
                         "need": r["need"], "p_base": round(r["p_base"] * 100), "p_boost": round(r["p_boost"] * 100),
                         "own": r["own_boost"], "sell": r["sell"]} for r in c["radiant"]],
            "odds": c["odds"], "layouts": c["layouts"], "best": c["best_layout"], "profit": c["profit_day"]})
    sources = {}
    for k, lst in C["colors"].items():
        out, seen = [], set()
        for s in sorted(lst, key=lambda s: KIND_ORDER.get(s["kind"], 9)):
            nm = n(s.get("item")) or n(s.get("seed")) or n(s["id"])
            if not s.get("icon") or not nm or nm in seen:
                continue
            seen.add(nm)
            out.append({"icon": s["icon"], "name": nm, "kind": s["kind"]})
        sources[k] = out
    R = C["rules"]
    out = {"crops": crops, "sources": sources, "layouts": C["layouts"],
           "levels": [{"level": L["level"], "tiers": L["unlock"].get("tiers", [])} for L in C["levels"]],
           "ferts": [{"id": f["id"], "key": f["key"], "name": n(f["id"]), "en": i18n.g("en", "n", f["id"]),
                      "unlock": f["unlock_level"], "sell": f["sell"]} for f in C["fertilizers"]],
           "pest": {"id": R["pest"], "name": n(R["pest"])},
           "market": {k: R["market"][k] for k in ("sell_limit", "off_week_discount", "schedule")},
           "plots": R["plots"], "radiant_rate": round(R["radiant_rate"] * 100),
           "ver": C["meta"]["version"].replace("-", "")[-12:]}
    if len(_CACHE) >= 3:
        _CACHE.pop(next(iter(_CACHE)))
    _CACHE[lang] = json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode()
    return _CACHE[lang]
