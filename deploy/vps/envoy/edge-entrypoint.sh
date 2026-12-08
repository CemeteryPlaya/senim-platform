#!/bin/sh
# Entrypoint edge стенда на VPS: подставляет домен стенда (SENIM_DOMAIN из stand.vars) в edge.yaml и запускает штатный
# entrypoint образа Envoy (он переходит на пользователя envoy). Конфиг Envoy переменных окружения не понимает.
# Домен проверяется: имя хоста из a-z, цифр, точек и дефисов — значение попадает в YAML как есть.
set -eu

src=/etc/envoy/edge.yaml
dst=/tmp/edge.yaml

case "${SENIM_DOMAIN:-}" in
  '' | *[!a-z0-9.-]* | .* | *. | *..*)
    echo "edge: SENIM_DOMAIN — нужно имя хоста стенда (a-z, цифры, точки, дефисы), получено «${SENIM_DOMAIN:-}»" >&2
    exit 1
    ;;
esac

sed "s/__SENIM_DOMAIN__/$SENIM_DOMAIN/g" "$src" >"$dst"
chmod 0644 "$dst"
grep -q "__SENIM_DOMAIN__" "$dst" && { echo "edge: в $dst осталась метка домена" >&2; exit 1; }

exec /docker-entrypoint.sh envoy -c "$dst" "$@"
