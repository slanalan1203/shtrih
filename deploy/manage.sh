#!/bin/bash
set -euo pipefail
umask 077
cd /opt/shtrih/current
export RELEASE="$(basename "$(pwd -P)")"
exec docker compose -p shtrih --env-file /opt/shtrih/config/live/private.env -f deploy/compose.yaml -f deploy/domain.yaml "$@"
