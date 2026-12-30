"""Настройки программы на этом компьютере и доступ с телефона в домашней сети.

data/settings.json — {prices, server, lan, key}. По умолчанию программа слушает только 127.0.0.1. Когда игрок включает телефон,
открывается второй слушатель на адресе домашней сети, и каждый запрос к нему обязан нести cookie с ключом из QR-кода.
data/sync/ — общие данные компьютера и телефона: {id, rev, keys: {имя: [ревизия, значение]}}. Выключение удаляет и ключ, и данные."""
import hmac
import ipaddress
import json
import os
import secrets
import shutil
import socket
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
FILE, SYNC = DATA / "settings.json", DATA / "sync"
KEYS = {"shots", "journal", "gifted", "learned", "missingNeighbors", "server", "level", "farmLevel", "setupDone", "giftPick", "soldDay",
        "triKeep", "compost", "todo"}
COOKIE = "petit_key"
_lock = threading.RLock()
_srv = {"ip": None, "http": None}


def _write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def _read(path, default):
    try:
        v = json.loads(path.read_text(encoding="utf-8"))
        return v if isinstance(v, dict) else default
    except (OSError, ValueError):
        return default


def settings():
    with _lock:
        s = _read(FILE, {})
        return {"prices": s.get("prices") is True, "server": s.get("server") or "", "lan": s.get("lan") is True and bool(s.get("key")), "key": s.get("key") or ""}


def change(req, port, handler):
    """Поменять настройки; включение телефона даёт новый ключ, выключение забывает телефоны и общие данные."""
    with _lock:
        s = settings()
        if isinstance(req.get("prices"), bool):
            s["prices"] = req["prices"]
        if isinstance(req.get("server"), str):
            s["server"] = req["server"][:12]
        if isinstance(req.get("lan"), bool) and req["lan"] != s["lan"]:
            s["lan"], s["key"] = req["lan"], secrets.token_urlsafe(12) if req["lan"] else ""
            shutil.rmtree(SYNC, ignore_errors=True)
        _write(FILE, s)
        listen(port, handler)
        return s


# ---- домашняя сеть
def lan_ip():
    """Адрес компьютера в домашней сети: только частные диапазоны (не VPN 100.64/10 и не белый адрес)."""
    nets = [ipaddress.ip_network(n) for n in ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")]
    for to in ("192.0.2.1", "192.168.1.1", "10.255.255.254"):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            try:
                s.connect((to, 9))   # UDP: ничего не отправляется, система только выбирает адрес
                ip = s.getsockname()[0]
            except OSError:
                continue
        if any(ipaddress.ip_address(ip) in n for n in nets):
            return ip
    return None


def listen(port, handler):
    """Привести слушатель домашней сети к настройкам; зовётся при запуске, после изменений и раз в минуту (адрес мог смениться)."""
    with _lock:
        ip = lan_ip() if settings()["lan"] else None
        if ip == _srv["ip"]:
            return
        if _srv["http"]:
            _srv["http"].shutdown()
            _srv["http"].server_close()
        _srv.update(ip=None, http=None)
        if ip:
            try:
                srv = ThreadingHTTPServer((ip, port), handler)
            except OSError as e:
                print(f"домашняя сеть {ip}:{port}: {e}")
                return
            srv.daemon_threads = True
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            _srv.update(ip=ip, http=srv)


def link(port):
    k = settings()["key"]
    return f"http://{_srv['ip']}:{port}/?k={k}" if _srv["ip"] and k else None


def key_ok(k):
    s = settings()
    return s["lan"] and hmac.compare_digest((k or "").encode(), s["key"].encode())


# ---- общие данные
def _store():
    d = _read(SYNC / "state.json", {})
    return d if isinstance(d.get("keys"), dict) and d.get("id") else {"id": secrets.token_hex(6), "rev": 0, "keys": {}}


def pull(since, sid):
    """Что изменилось после ревизии since; хранилище другое (телефон забыли, данные стёрли) — отдаём всё."""
    with _lock:
        d = _store()
        if not d["rev"]:
            return {"id": None, "rev": 0, "keys": {}}
        since = since if sid == d["id"] else 0
        return {"id": d["id"], "rev": d["rev"], "keys": {k: v for k, (r, v) in d["keys"].items() if r > since}}


def push(req):
    """Записать ключи. Если какой-то из них уже изменён другим устройством — ничего не пишем и отдаём его новое значение."""
    keys = {k: v for k, v in (req.get("keys") or {}).items() if k in KEYS and isinstance(v, str)}
    with _lock:
        d = _store()
        base = req.get("rev") or 0 if req.get("id") == d["id"] else 0
        if not req.get("force") and any(d["keys"].get(k, [0])[0] > base for k in keys):
            return {"conflict": True, **pull(base, d["id"])}
        others = not req.get("force") and any(r > base for r, _ in d["keys"].values())   # чужое, что устройство ещё не видело
        d["rev"] += 1
        d["keys"].update({k: [d["rev"], v] for k, v in keys.items()})
        _write(SYNC / "state.json", d)
        return {"id": d["id"], "rev": d["rev"], "others": others}
