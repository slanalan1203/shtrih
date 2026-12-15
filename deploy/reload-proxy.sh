#!/bin/sh
set -eu
cd /opt/shtrih
# Only act on the container serving the approved hostname.
container=$(docker ps -q --filter label=com.docker.compose.service=proxy --filter label=com.docker.compose.project=shtrih)
test -n "$container"
docker exec "$container" nginx -t
docker exec "$container" nginx -s reload
