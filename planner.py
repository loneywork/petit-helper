"""Планы поверх инвентаря: меню на весь инвентарь, подарки на день, разбор «сколько чего продать, подарить, оставить»."""
import json

import compost
import crops
import gifts
from gametime import game_day
import petit_cook as pc
from recognize import DATA

PRICES_FILE = DATA / "game" / "prices.json"
DIY_FILE = DATA / "game" / "diy_uses.json"
DIY = json.loads(DIY_FILE.read_text(encoding="utf-8")) if DIY_FILE.exists() else {}
SURPLUS = 60  # сверх этого материал для мастерской считаем излишком


def usable_recipes(level=None, missing=(), learned=None, kitchen=None):
    out = []
    for r in pc.recipes():
        if not r["slots"] or pc.blocked(r, level, set(missing)):
            continue
        if learned is not None and r["name"] not in learned:
            continue
        if kitchen and r["kitchen"] != kitchen:
            continue
        out.append(r)
    return out


def menu(inv, level=None, missing=(), learned=None, kitchen=None, max_same=None):
    """Жадно: каждый раз готовим блюдо с наибольшей силой на один ингредиент, пока что-то готовится."""
    left = {pc.canonical(n): c for n, c in inv.items() if c > 0}
    recipes = usable_recipes(level, missing, learned, kitchen)
    slots = [s for r in recipes for s in r["slots"]]
    left = {n: c for n, c in left.items() if any(pc.fits(n, s) for s in slots)}  # лишнее только замедляет подбор
    plan, cooked = [], {}
    for _ in range(300):
        best = None
        for r in recipes:
            if max_same and cooked.get(r["name"], 0) >= max_same:
                continue
            p = pc.assign(r["slots"], left)
            if not p:
                continue
            value = (r["strength"] or 0) / len(r["slots"])
            if not best or value > best[0]:
                best = (value, r, p)
        if not best:
            break
        _, r, p = best
        for x in p:
            left[x] -= 1
        cooked[r["name"]] = cooked.get(r["name"], 0) + 1
        plan.append((r, p))
    grouped = {}
    for r, p in plan:
        g = grouped.setdefault(r["name"], {"recipe": r, "count": 0, "picks": []})
        g["count"] += 1
        g["picks"].append(p)
    used = {}
    for _, p in plan:
        for x in p:
            used[x] = used.get(x, 0) + 1
    return {"dishes": list(grouped.values()), "strength": sum(r["strength"] or 0 for r, _ in plan),
            "used": used, "count": len(plan)}




def gift_plan(inv, cookable, missing=(), gifted=(), picked=None, server=None, made=None):
    """По одному подарку на соседа: сначала обожает, потом нравится; внутри дешевле, готовка чуть «дороже».
    Именинники — первыми. Весь план выполним сразу: и подарки, и продукты для блюд вычитаются из одного остатка.
    picked {сосед: предмет} — выбор игрока: он берёт из остатка раньше советов программы; не хватило — lost, предлагаем своё.
    made {блюдо: порций} — уже приготовлено сегодня и ещё не подарено: продуктов на такой подарок не нужно.
    Кому сегодня уже подарено, тому ничего не предлагаем (что подарено, знает журнал интерфейса)."""
    today = game_day(server=server).strftime("%m-%d")
    left, ready = dict(inv), {n: c for n, c in (made or {}).items() if c > 0}
    slots = {r["name"]: r["slots"] for r in pc.recipes()}
    picked = {n: x for n, x in (picked or {}).items() if n not in gifted}

    def take(g, only=None):
        """Лучший вариант, на который хватает остатка; продукты сразу вычитаются."""
        for kind in ("love", "like"):
            # при одной реакции — где больше доверия (base_bond), затем дешевле, затем чего больше
            # (после 10 шт. всё равно: иначе план менялся бы от продажи излишка)
            # готовое и то, что надо приготовить, сравниваем вместе: за хлопоты у плиты прибавляем COOK_COST к цене
            both = [(x, f"{kind}_{k}") for k in ("have", "cook") for x in g[f"{kind}_{k}"]]
            for x, key in sorted(both, key=lambda t: (not ready.get(t[0]["name"]), -bond(t[0]["name"]), price(t[0]["name"]) + COOK_COST * t[1].endswith("cook"),
                                                      -min(10, left.get(t[0]["name"], 0)), t[0]["name"])):
                if only and x["name"] != only:
                    continue
                if key.endswith("_have"):
                    picks = [x["name"]] if left.get(x["name"], 0) > 0 else None
                elif ready.get(x["name"], 0) > 0:
                    ready[x["name"]] -= 1
                    return {"name": x["name"], "verdict": kind, "cook": False, "made": True, "why": x["why"], "picks": []}
                else:
                    picks = pc.assign(slots[x["name"]], {n: c for n, c in left.items() if c > 0})
                if not picks:
                    continue
                for n in picks:
                    left[n] -= 1
                return {"name": x["name"], "verdict": kind, "cook": key.endswith("_cook"), "why": x["why"], "picks": picks}
        return None

    rows = gifts.suggest(inv, list(dict.fromkeys([*ready, *cookable])), missing)
    rows.sort(key=lambda g: (g["birthday"] != today, not g["love_have"] and not g["love_cook"]))
    mine = {g["name"]: take(g, picked[g["name"]]) for g in rows if g["name"] in picked}
    plan = []
    for g in rows:
        n = g["name"]
        plan.append({"neighbor": n, "birthday_today": g["birthday"] == today, "gifted": n in gifted,
                     "picked": bool(mine.get(n)), "lost": picked[n] if n in picked and not mine[n] else None,
                     "choice": None if n in gifted else mine.get(n) or take(g)})
    return plan


def bond(name):
    """Сколько доверия даёт подарок (без надбавок за любимое)."""
    return (gifts.INFO.get(name) or {}).get("base_bond") or 1


DISHES = {r["name"]: r for r in pc.recipes()}


def price(name):
    """Цена продажи одной штуки; у блюда — минимум по самым дешёвым ингредиентам (BItemCfg.price блюд не цена продажи)."""
    return (pc.dish_price(DISHES[name])[0] if name in DISHES else pc.sell_price(name)) or 0


SEEDS = {c["en"] for c in crops.C["crops"]}  # семена культур: их сажают, а не продают
COOK_COST = 40  # на сколько монет готовое должно быть дороже, чтобы вместо него готовить
GIFT_STOCK = 7  # сколько любимого подарка беречь на следующие дни
PART_ORDER = ("market", "sell", "compost", "gift", "plant", "cook", "craft", "keep")  # по первой части строка попадает в группу


def triage(inv, level=None, missing=(), learned=None, gifted=(), picked=None, keep=10, server=None, market=None, sold=None, made=None):
    """Делит каждую стопку: подарить (план на сегодня) → посадить → на готовку (keep шт. и продукты для блюд-подарков)
    → запас мастерской (SURPLUS) → любимые подарки впрок → остаток на рынок, продать или в компост. Сумма n частей равна количеству.
    market — crops.market_now(): остаток культур периода идёт на рынок (не больше limit в день на культуру), сверх лимита — Гленну.
    sold — {культура: сколько уже продано рынку сегодня}."""
    inv = {pc.canonical(n): c for n, c in inv.items() if c > 0 and not n.startswith("cloth:")}
    recipes = usable_recipes(level, missing, learned)
    status = pc.cook(inv, level, missing)
    can = {t["recipe"]["name"] for t in status if t["picks"]}
    active = {n for n in gifts.NEIGHBORS if n not in missing}
    pitch = {}
    if PRICES_FILE.exists():
        pitch = json.loads(PRICES_FILE.read_text(encoding="utf-8")).get("pitch_and_profit", {}).get("requested_tags", {})
    give, for_gift = {}, {}  # предмет → соседи; предмет → [(блюдо, сосед)] для подарков, которые сначала готовят
    for e in gift_plan(inv, [t["recipe"]["name"] for t in status if t["picks"] and not t["blocked"]], missing, gifted, picked, server, made):
        c = e["choice"]
        for x in c["picks"] if c else ():
            if c["cook"]:
                for_gift.setdefault(x, []).append((c["name"], e["neighbor"]))
            else:
                give.setdefault(x, []).append(e["neighbor"])
    out, market_left = [], {}  # культура → сколько ещё возьмёт рынок сегодня
    for name, cnt in inv.items():
        v = pc.ITEMS.get(name, {})
        left, parts = cnt, []

        def part(k, n, **kw):
            nonlocal left
            n = min(n, left)
            if n > 0:
                left -= n
                parts.append({"k": k, "n": n, **kw})

        def rest(n):
            """Запасы не складываются: до n штук остаётся всего, считая уже отложенное."""
            return max(0, n - cnt + left)

        # сначала блюда, которые можно приготовить сейчас, среди них — где предмет назван точнее всего (узкий слот)
        fit = [(r["name"] not in can, min(w), r["name"]) for r in recipes
               if (w := [len(pc._SLOT_FITS.get(id(s), ())) for s in r["slots"] if pc.fits(name, s)])]
        fit.sort(key=lambda t: t[:2])
        loves = [n for n in gifts.REACT.get(name, {}).get("love", []) if n in active]
        mat, diy, one = compost.material(name), DIY.get(name, []), price(name)
        part("gift", len(give.get(name, ())), nbs=give.get(name))
        if name in SEEDS:
            part("plant", left)
        own = for_gift.get(name, [])
        if own or fit:
            for_dishes = {d for d, _ in own} or {fit[0][2]}
            part("cook", max(len(own), rest(keep) if fit else 0), dish=min(for_dishes) if len(for_dishes) == 1 else None,
                 nbs=list(dict.fromkeys(n for _, n in own)), more=0 if own else len(fit) - 1)
        if diy:
            part("craft", rest(SURPLUS), recipes=len(diy), diy=diy[0])
        elif loves:
            part("keep", rest(GIFT_STOCK), nbs=loves)
        # продукты компостер по умолчанию не трогает, поэтому их излишек продаём даже за бесценок
        if left and (gm := (market or {}).get("items", {}).get(name)):
            today = min(left, market_left.setdefault(gm["seed"], max(0, market["limit"] - int((sold or {}).get(str(gm["seed"]), 0)))))
            market_left[gm["seed"]] -= today
            part("market", today, today=today, seed=gm["seed"], lo=gm["price"][0], hi=gm["price"][1])
            part("sell", left, v=one * left, aleo=[], over=True)   # сверх лимита: Гленну или завтра на рынок
        elif mat and (one <= 5 and not fit or not one):
            part("compost", left, bar=mat["bar"])
        elif one:
            part("sell", left, v=one * left, aleo=[t for t in pitch if t in (v.get("tags") or [])])
        part("keep", left)
        parts.sort(key=lambda p: PART_ORDER.index(p["k"]))
        out.append({"name": name, "count": cnt, "quality": v.get("quality", 0), "price": one, "parts": parts})
    out.sort(key=lambda x: (PART_ORDER.index(x["parts"][0]["k"]), -x["price"] * x["parts"][0]["n"]))
    return out
