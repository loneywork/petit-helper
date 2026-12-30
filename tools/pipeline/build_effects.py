"""build/effects/effects.json: эффекты блюд из BBuffCfg — описание на 15 языках, длительность или число применений, для чего.

Ключ — EN-название эффекта, как в recipes.json → effect. Поля: for — занятие (фильтр «Для чего»; нет у «Таинственного вкуса»),
secs — длительность, uses — на сколько применений хватает (у эффектов без длительности — запас BBuffCfg.stacklimit),
gift — срабатывает, когда блюдо подарили (givebuffidlist), desc — {язык: описание}.
Отдельный файл, а не секция i18n: описаний всего 18, и нужны они только окну блюда.
"""
from build_i18n import LANGS, clean
from common import dump, excel, out_dir, textmap, vkey

# занятие — по значку эффекта в игре (BBuffCfg.bufficon)
FOR = {"QuickFell": "fell", "GridWater": "water", "QuickDig": "dig", "EasyFish": "fish", "LightBody": "sneak", "ShareJoy": "share"}


def used():
    """id эффектов, которые дают рецепты: {id: срабатывает при дарении}."""
    out = {}
    for r in excel("BCookRecipeCfg"):
        for ids, probs, gift in (("buffidlist", "buffproblist", False), ("givebuffidlist", "givebuffproblist", True)):
            for i, p in zip((r.get(ids) or "").split("|"), (r.get(probs) or "").split("|")):
                if i and int(p or 0) > 0:
                    out[int(i)] = gift
    return out


def main():
    buffs, gift, en = {x["id"]: x for x in excel("BBuffCfg")}, used(), textmap("EN")
    effects, texts = {}, {}
    for i in sorted(gift):
        x = buffs[i]
        name = clean(en.get(str(x["textid_buffname"])))
        if not name:
            continue
        kind = FOR.get((x.get("bufficon") or "").rsplit("_", 1)[-1])
        secs = x.get("durationseconds") or 0
        e = {"id": i, **({"for": kind} if kind else {}), **({"gift": True} if gift[i] else {})}
        if secs > 1:
            e["secs"] = secs
        elif not secs and x.get("stacklimit", 1) > 1:
            e["uses"] = x["stacklimit"]
        if name in effects and {**effects[name], "id": 0} != {**e, "id": 0}:
            raise SystemExit(f"разные эффекты с названием {name}: {effects[name]['id']} и {i}")
        effects.setdefault(name, {**e, "desc": {}})
        texts.setdefault(name, str(x["textid_buffdescription"]))
    del en
    for code, tm_name in LANGS.items():
        tm = textmap(tm_name)
        for name, h in texts.items():
            if d := clean(tm.get(h), desc=True):
                effects[name]["desc"][code] = d
        del tm
    dump(out_dir("effects") / "effects.json", {"meta": {"version": vkey()}, "effects": effects})
    no = [n for n, e in effects.items() if len(e["desc"]) < len(LANGS)]
    print("effects:", len(effects), "без части переводов:", no or "нет")


if __name__ == "__main__":
    main()
