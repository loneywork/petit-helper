"""Подбор партии для компостера по модели из клиента игры (data/game/compost.json, см. research/compost/REPORT.md).

- У каждого предмета очки N (Vigor → «Суперкачество»/QualityPro), P (Growth → «Суперскорость»/FastGro),
  K (Yield → «Крупноплод»/YieldBoost) и «вес» score; всё по рангу предмета.
- Мешков: ступени по сумме score (меньше 7 → 2, от 7 → 10, дальше 15, 20, … до потолка уровня фермерства).
- Тип каждого мешка: веса 5000 / 2500 / 2500; QualityPro +2000, если N ≥ 8 и K ≥ 2; FastGro +2000, если P ≥ 6 и K ≥ 2
  (если выполнены оба условия, бонус получает только QualityPro — более высокий приоритет).
"""
import json

from recognize import DATA

C = json.loads((DATA / "game" / "compost.json").read_text(encoding="utf-8"))
ITEMS = {x["name"]: x for x in C["items"]}
BARS = ("yield", "vigor", "maturity")
FERT = {"yield": "YieldBoost", "vigor": "QualityPro", "maturity": "FastGro"}
UNLOCK_LEVEL = {"yield": 3, "vigor": 4, "maturity": 6}
BAR_OF = {"yield": "k", "vigor": "n", "maturity": "p"}


def material(name):
    x = ITEMS.get(name)
    if not x:
        return None
    vals = {"vigor": x["n"], "maturity": x["p"], "yield": x["k"]}
    return {"kind": x.get("category"), "bar": max(vals, key=vals.get), "points": max(vals.values()),
            "n": x["n"], "p": x["p"], "k": x["k"], "score": x["score"], "tier": x.get("rank", 0)}


def tiers(level):
    return C["tiers_by_plantlevel"][str(max(1, min(13, int(level or 1))))]


def bags_for(score, level):
    t = tiers(level)
    bags = 2
    for row in t["score_to_bags"]:
        if score >= row["score_min"]:
            bags = row["bags"][0]
    bags = min(bags, t["cap"])
    minutes = next((r["minutes"] for r in t["time"] if r["num_max"] >= bags), None)
    return bags, minutes


def weights(N, P, K):
    w = {"yield": 5000, "vigor": 2500, "maturity": 2500}
    if N >= 8 and K >= 2:
        w["vigor"] += 2000
    elif P >= 6 and K >= 2:
        w["maturity"] += 2000
    s = sum(w.values())
    return {b: v / s for b, v in w.items()}


RESERVE_COST = 1000  # «цена» единицы из запаса для мастерской: берём её, только если без неё мешков выйдет меньше


def plan(inv, target, size=50, keep=0, no_rare=True, protected=(), level=6, price=lambda n: 0, reserve=lambda n: 0):
    """Партия с наибольшим числом нужных мешков, а при равенстве самая дешёвая (price — цена продажи предмета).
    reserve(n) — сколько штук n беречь для мастерской: они идут в партию последними."""
    pool = {}  # (имя, из запаса?) -> (сколько, материал, цена с надбавкой за запас)
    for name, cnt in inv.items():
        m = material(name)
        if not m or name in protected or (no_rare and m["tier"] >= 2) or cnt - keep <= 0:
            continue
        spare = max(0, cnt - max(keep, reserve(name)))
        for held, n in ((False, spare), (True, cnt - keep - spare)):
            if n:
                pool[name, held] = (n, m, price(name) + RESERVE_COST * held)
    goal = tiers(level)["score_to_bags"][-1]["score_min"]

    def attempt(order):
        """Жадный набор; order(цена, очки, сколько есть) — ключ сортировки предметов."""
        picks, tot = {}, {"n": 0.0, "p": 0.0, "k": 0.0, "score": 0.0}

        def count():
            return sum(picks.values())

        def add(key):
            free, m, _ = pool[key]
            if picks.get(key, 0) >= free or count() >= size:
                return False
            picks[key] = picks.get(key, 0) + 1
            for x in tot:
                tot[x] += m[x]
            return True

        def allowed(m):
            """Не ломаем условия бонуса цели."""
            if target == "maturity":
                return tot["n"] + m["n"] < 8
            if target == "yield":
                return m["k"] == 0 or tot["k"] + m["k"] < 2
            return True

        def fill(value_key, need):
            for key, (free, m, cost) in sorted(((k, v) for k, v in pool.items() if v[1][value_key] > 0),
                                               key=lambda t: order(t[1][2], t[1][1][value_key], t[1][0])):
                while tot[value_key] < need and allowed(m) and add(key):
                    pass
            return tot[value_key] >= need

        ok = True
        if target in ("vigor", "maturity"):
            ok &= fill("k", 2)
            ok &= fill("n", 8) if target == "vigor" else fill("p", 6)
        fill("score", goal)  # добираем «вес» партии до потолка мешков
        cost = sum(pool[k][2] * n for k, n in picks.items())
        bags = bags_for(tot["score"], level)[0]
        return (bags * weights(tot["n"], tot["p"], tot["k"])[target], bags, -cost, -count()), picks, tot, ok

    # чем больше mu, тем важнее уложиться в число предметов, а не в цену; последний порядок — самые весомые вперёд
    orders = [lambda c, v, f, mu=mu: ((c + mu) / v, -f) for mu in (0, 1, 2, 4, 8, 16, 32, 64, 256, 1024, 8192)]
    orders.append(lambda c, v, f: (-v, -f))
    _, by_key, tot, ok = max((attempt(o) for o in orders), key=lambda r: r[0])
    picks = {}
    for (name, _), n in by_key.items():
        picks[name] = picks.get(name, 0) + n
    mats = {name: m for (name, _), (_, m, _) in pool.items()}
    bags, minutes = bags_for(tot["score"], level)
    share = weights(tot["n"], tot["p"], tot["k"])
    return {
        "picks": [{"name": n, "count": c, **mats[n]} for n, c in sorted(picks.items(), key=lambda t: -t[1])],
        "count": sum(picks.values()), "value": sum(price(n) * c for n, c in picks.items()), "totals": {"vigor": tot["n"], "maturity": tot["p"], "yield": tot["k"]},
        "score": tot["score"], "score_goal": goal, "bags": bags, "minutes": minutes, "cap": tiers(level)["cap"],
        "shares": {b: round(100 * v) for b, v in share.items()}, "expected": round(bags * share[target]),
        "bonus_ok": ok, "available": sum(v[0] for v in pool.values()),
    }
