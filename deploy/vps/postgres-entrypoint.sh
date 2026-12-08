#!/bin/sh
# Entrypoint Postgres стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.2 и 5.3).
# Сертификат и ключ Postgres (certs/postgres*.pem, SAN postgres, CA стенда) смонтированы только для чтения с правами
# каталога стенда; Postgres не стартует с ключом, доступным группе или всем, и с ключом чужого владельца. Поэтому они
# копируются во внутренний путь с владельцем postgres (ключ — 0600), затем штатный entrypoint образа с ssl=on.
set -eu

src=/certs
dst=/etc/senim-postgres-tls

[ -r "$src/postgres.pem" ] && [ -r "$src/postgres-key.pem" ] ||
  { echo "postgres: нет $src/postgres.pem или $src/postgres-key.pem (senim init)" >&2; exit 1; }

install -d -o postgres -g postgres -m 0700 "$dst"
install -o postgres -g postgres -m 0644 "$src/postgres.pem" "$dst/server.pem"
install -o postgres -g postgres -m 0600 "$src/postgres-key.pem" "$dst/server-key.pem"

exec docker-entrypoint.sh postgres \
  -c ssl=on \
  -c "ssl_cert_file=$dst/server.pem" \
  -c "ssl_key_file=$dst/server-key.pem" \
  "$@"
