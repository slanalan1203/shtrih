#!/bin/sh
set -eu
cd /opt/shtrih
status=0
for name in shtrih shtrih-site; do
    test -f "/etc/letsencrypt/renewal/$name.conf" || continue
    ./certbot/bin/certbot renew --cert-name "$name" --no-random-sleep-on-renew --deploy-hook /opt/shtrih/reload-proxy.sh "$@" || status=1
done
exit "$status"
