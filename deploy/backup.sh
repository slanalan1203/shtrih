#!/bin/bash
set -euo pipefail
umask 077
# Binary objects are immutable. Dump the metadata first, then collect all referenced files.
project=shtrih
if [ "${1:-}" = --test ]; then
    project=shtrih-rc
elif [ "$#" -gt 0 ]; then
    exit 2
fi
root=/opt/shtrih/backups/$project
install -d -m 700 "$root"
where="$(mktemp -d "$root/$(date -u +%Y%m%d-%H%M%S)-XXXXXXXX")"
cd "$where"
pg=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=database")
web=$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=classroom")
test -n "$pg" && test -n "$web" || { echo "Проверьте контейнеры проекта" >&2; exit 1; }
image=$(docker inspect "$web" --format '{{.Config.Image}}')
[[ "$image" =~ ^shtrih-classroom:[a-z0-9._-]+$ ]]
volume=$(docker inspect "$web" --format '{{range .Mounts}}{{if eq .Destination "/app/.data"}}{{.Name}}{{end}}{{end}}')
test "$volume" = "${project}_files"
docker exec "$pg" pg_dump -U postgres -d shtrih --format=custom --no-owner --no-acl > data.dump
docker run --rm --network none --read-only --cap-drop ALL \
    --mount "type=volume,source=$volume,target=/app/.data,readonly" \
    --entrypoint tar "$image" -C /app/.data -cf - . > files.tar
docker exec -i "$pg" pg_restore --list < data.dump >/dev/null
tar -tf files.tar >/dev/null
printf '%s\n' "$image" > image.txt
sha256sum data.dump files.tar image.txt > SHA256SUMS
echo "$where"
