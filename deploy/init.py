#!/usr/bin/env python3
"""Generate a private deployment configuration. Read only a teacher code hash on stdin."""
from ipaddress import IPv4Address
from pathlib import Path
import os
import re
import secrets
import sys

os.umask(0o077)
root = Path(__file__).resolve().parent
config = Path(sys.argv[1]).resolve()
address = str(IPv4Address(sys.argv[2]))
domain = sys.argv[3] if len(sys.argv) > 3 else ""
if domain and (len(domain) > 220 or not re.fullmatch(r"[a-z0-9-]+(?:[.][a-z0-9-]+)+", domain)):
    raise SystemExit("Проверьте имя сайта.")
digest = sys.stdin.readline().strip()
if not re.fullmatch(r"[a-f0-9]{64}", digest):
    raise SystemExit("Нужен SHA-256 кода регистрации в шестнадцатеричном формате.")
if not re.fullmatch(r"/opt/shtrih/config/[a-z0-9_-]+", str(config)):
    raise SystemExit("Проверьте каталог конфигурации.")
config.mkdir(mode=0o700, exist_ok=False)
(config / "telegram").mkdir(mode=0o755)
params = dict(PUBLIC_IP=address, PUBLIC_HOST=domain or address, CONFIG_DIR=str(config), TEACHER_CODE_HASH=digest,
              DB_ADMIN_PASSWORD=secrets.token_hex(32), APP_DB_PASSWORD=secrets.token_hex(32),
              TURN_SECRET=secrets.token_hex(48))
with (config / "private.env").open("x") as f:
    for key, value in params.items():
        f.write(key + "=" + value + "\n")
for name in ("nginx.conf", "turnserver.conf"):
    dest = config / name
    raw = (root / name).read_text().replace("__PUBLIC_IP__", address)
    if domain and name == "nginx.conf":
        shared, app = (root / "nginx.conf").read_text().split("# APPLICATION", 1)
        raw = shared.split("server {", 1)[0]
        raw += (root / "nginx-domain.conf").read_text().replace("__PUBLIC_DOMAIN__", domain).replace("__PUBLIC_IP__", address)
        raw += app.replace("__PUBLIC_IP__", domain).replace("/live/shtrih/", "/live/shtrih-site/").replace(" ssl default_server;", " ssl;")
    dest.write_text(raw.replace("__TURN_SECRET__", params["TURN_SECRET"]))
    if name == "turnserver.conf":
        os.chown(dest, 65534, 65534)
        dest.chmod(0o400)
print("Конфигурация создана в", config)
