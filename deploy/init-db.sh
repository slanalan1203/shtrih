#!/bin/sh
set -eu
psql --set=ON_ERROR_STOP=1 --username postgres --dbname shtrih <<'SQL'
\getenv app_password APP_DB_PASSWORD
CREATE ROLE shtrih LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT, CREATE ON DATABASE shtrih TO shtrih;
GRANT USAGE, CREATE ON SCHEMA public TO shtrih;
SQL
