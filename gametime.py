"""Время сервера игры: часы и игровые сутки (то же считает gameDay() в app.js)."""
import datetime

# серверы игры: смещение от UTC, часы (research/loop/r1/scout-needs.md, в таблицах клиента его нет); те же ключи — SERVERS в app.js
SERVERS = {"america": -5, "europe": 1, "asia": 8, "tw": 8}
DAY_RESET = 6


def server_now(now=None, server=None):
    """Часы сервера игры (без пояса, как даты в таблицах игры); сервер не выбран — часы компьютера."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    zone = datetime.timezone(datetime.timedelta(hours=SERVERS[server])) if server in SERVERS else None
    return now.astimezone(zone).replace(tzinfo=None)


def game_day(now=None, server=None):
    """Игровые сутки: сброс в 06:00 по серверу. То же считает gameDay() в app.js."""
    return (server_now(now, server) - datetime.timedelta(hours=DAY_RESET)).date()
