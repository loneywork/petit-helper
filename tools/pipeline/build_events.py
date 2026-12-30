"""build/events/events.json: особые вехи на один день (праздники) с датами и текстами на 15 языках, для экрана «Сегодня».

BLimitTimeDailyMissionCfg — когда, BLimitTimeMissionGroupCfg — какие вехи (contenttext). Ключи TextMap здесь — хеш строки
(h = h*31 + код символа, 32 бита), а не готовый номер, как в остальных таблицах.
"""
from build_i18n import LANGS, clean
from common import dump, excel, out_dir, textmap, vkey


def key(s):
    h = 0
    for c in s.encode():
        h = (h * 31 + c) & 0xFFFFFFFF
    return str(h)


def main():
    groups = {}
    for m in excel("BLimitTimeMissionGroupCfg"):
        groups.setdefault(str(m["groupid"]), []).append(key(m["contenttext"]))
    events = [{"from": e["starttime"], "to": e["endtime"], "keys": groups[str(e["groupid"])], "text": {}}
              for e in excel("BLimitTimeDailyMissionCfg") if str(e["groupid"]) in groups]
    for code, name in LANGS.items():
        tm = textmap(name)
        for e in events:
            e["text"][code] = [clean(tm.get(k)) for k in e["keys"]]
        del tm
    no = [(e["from"], c) for e in events for c, x in e["text"].items() if not all(x)]
    if no:
        raise SystemExit(f"вехи без текста: {no[:5]}")
    for e in events:
        del e["keys"]
    dump(out_dir("events") / "events.json", {"meta": {"version": vkey()}, "events": events})
    print("events:", len(events), ", ".join(e["from"][:10] for e in events))


if __name__ == "__main__":
    main()
