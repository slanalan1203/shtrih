#!/bin/bash
set -euo pipefail
umask 077
directory="$(realpath -e -- "${1:?Укажите папку резервной копии}")"
[[ "$directory" =~ ^/opt/shtrih/backups/(shtrih|shtrih-rc)/[0-9]{8}-[0-9]{6}-[A-Za-z0-9]+$ ]]
cd "$directory"
sha256sum -c SHA256SUMS
# A separate temporary database, with no network, ports or production volumes.
name="shtrih-check-$(openssl rand -hex 8)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
temp=$(docker run --name "$name" --rm --network none --tmpfs /var/lib/postgresql/data:rw,mode=0700 \
    --env POSTGRES_PASSWORD --env POSTGRES_DB=verify -d \
    postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7)
trap 'docker stop --time 5 "$temp" >/dev/null' EXIT
for n in {1..55}; do
    if docker exec "$temp" pg_isready -h 127.0.0.1 -U postgres -d verify >/dev/null; then break; fi
    sleep 1
done
docker exec -i "$temp" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d verify < data.dump
docker exec "$temp" psql --no-psqlrc -v ON_ERROR_STOP=1 -At -U postgres -d verify \
    -c 'SELECT id, size FROM "Asset" WHERE backend=$$disk$$' | python3 -c '
import sys, tarfile
with tarfile.open("files.tar") as archive:
    objects = {f.name.removeprefix("./"): f.size for f in archive if f.isfile()}
    count = 0
    for line in sys.stdin:
        ident, size = line.strip().split("|")
        if objects.get("files/" + ident) != int(size):
            raise SystemExit("Размер или наличие файла не совпадает с базой")
        count += 1
    print("OK · База восстановлена отдельно, проверено вложений по идентификатору и размеру", count)
'
