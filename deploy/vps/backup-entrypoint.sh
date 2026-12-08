#!/bin/sh
# Резервные копии стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.6). Контейнер
# backup (postgres:17-alpine: pg_dump/pg_restore 17, busybox crond, tzdata); каталог копий — /backups, том файлов web —
# /storage. Базы — по TLS с проверкой сертификата Postgres по CA стенда.
#
#   cron                  — crontab (0600) с подставленными паролями и тегом (у заданий crond нет окружения контейнера):
#                           в 03:00 по Алматы — now; затем crond -f. Вывод заданий — в stdout контейнера.
#   now [строка …]        — набор backups/<ГГГГ-ММ-ДД-ЧЧММ>/ (0700, файлы 0600): web.dump, identity.dump (pg_dump -Fc),
#                           storage.tar.gz, manifest (время, SENIM_TAG и строки-аргументы: образы — их пишет senim backup).
#                           Хранятся 7 последних наборов.
#   restore <набор>       — pg_restore --clean --if-exists обеих баз и файлы целиком (web, identity и cron остановлены —
#                           это делает senim restore).
set -eu

BACKUPS=/backups
STORAGE=/storage
KEEP=7
SCHEDULE='0 3 * * *'
CRONTAB=/etc/crontabs/root
SELF=/usr/local/bin/senim-backup.sh

export PGHOST=postgres PGPORT=5432 PGSSLMODE=verify-full PGSSLROOTCERT=/certs/ca.pem PGCONNECT_TIMEOUT=10

die() {
  echo "backup: $*" >&2
  exit 1
}

usage() {
  cat >&2 <<'EOF'
usage:
  cron
  now [строка манифеста …]
  restore <ГГГГ-ММ-ДД-ЧЧММ>
EOF
  exit 2
}

# Пароли — hex (tools/standinit), тег — имя тега Docker: подставляются в crontab без кавычек.
hex_or_die() {
  case "$2" in
    '' | *[!0-9a-f]*) die "$1: нужен hex-пароль из stand.vars" ;;
  esac
}

check_env() {
  hex_or_die WEB_DB_PASSWORD "${WEB_DB_PASSWORD:-}"
  hex_or_die IDENTITY_OWNER_PASSWORD "${IDENTITY_OWNER_PASSWORD:-}"
  case "${SENIM_TAG:-}" in
    '' | *[!A-Za-z0-9._-]*) die "SENIM_TAG: нужен тег образов (буквы, цифры, . _ -)" ;;
  esac
}

set_tz() {
  if [ -n "${TZ:-}" ] && [ -f "/usr/share/zoneinfo/$TZ" ]; then
    ln -sf "/usr/share/zoneinfo/$TZ" /etc/localtime
  fi
}

cmd_cron() {
  [ $# -eq 0 ] || usage
  check_env
  set_tz
  mkdir -p "${CRONTAB%/*}"
  (
    umask 077
    printf '%s TZ=%s SENIM_TAG=%s WEB_DB_PASSWORD=%s IDENTITY_OWNER_PASSWORD=%s /bin/sh %s now >/proc/1/fd/1 2>&1\n' \
      "$SCHEDULE" "${TZ:-UTC}" "$SENIM_TAG" "$WEB_DB_PASSWORD" "$IDENTITY_OWNER_PASSWORD" "$SELF" >"$CRONTAB"
  )
  chmod 0600 "$CRONTAB"
  echo "backup: cron — расписание «$SCHEDULE» ($(date '+%Z %z')), копии в $BACKUPS, хранится $KEEP"
  # -d 9: crond пишет в stderr только ошибки; на уровне 8 он печатал бы строку задания — с паролями.
  exec crond -f -d 9
}

# Имя набора — минута начала; если набор этой минуты уже есть, ждём следующую.
set_name() {
  i=0
  while :; do
    name=$(date '+%Y-%m-%d-%H%M')
    [ -e "$BACKUPS/$name" ] || return 0
    i=$((i + 1))
    [ "$i" -le 13 ] || die "набор $name уже есть"
    sleep 5
  done
}

prune() {
  sets=$(find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]' | sort)
  count=$(printf '%s\n' "$sets" | grep -c . || true)
  extra=$((count - KEEP))
  [ "$extra" -gt 0 ] || return 0
  printf '%s\n' "$sets" | head -n "$extra" | while IFS= read -r old; do
    rm -rf "$old"
    echo "backup: удалён старый набор ${old##*/}"
  done
}

cmd_now() {
  check_env
  set_tz
  umask 077
  [ -d "$BACKUPS" ] || die "нет каталога $BACKUPS"
  chmod 0700 "$BACKUPS"
  set_name
  tmp="$BACKUPS/.tmp-$name"
  rm -rf "$tmp"
  mkdir -m 0700 "$tmp"
  # Незаконченный набор не остаётся под именем набора (его не возьмут restore и счёт хранения).
  trap 'rm -rf "$tmp"' EXIT
  PGPASSWORD=$WEB_DB_PASSWORD pg_dump -Fc -U web -d web -f "$tmp/web.dump"
  PGPASSWORD=$IDENTITY_OWNER_PASSWORD pg_dump -Fc -U identity_owner -d identity -f "$tmp/identity.dump"
  tar -czf "$tmp/storage.tar.gz" -C "$STORAGE" .
  {
    echo "time=$(date '+%Y-%m-%dT%H:%M:%S%z')"
    echo "tag=$SENIM_TAG"
    for line in "$@"; do
      echo "$line"
    done
  } >"$tmp/manifest"
  chmod 0600 "$tmp"/*
  mv "$tmp" "$BACKUPS/$name"
  trap - EXIT
  echo "backup: $(date '+%Y-%m-%d %H:%M:%S %z') набор $name готов"
  prune
}

cmd_restore() {
  [ $# -eq 1 ] || usage
  case "$1" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]) ;;
    *) die "набор: имя вида ГГГГ-ММ-ДД-ЧЧММ (каталог в backups/), получено «$1»" ;;
  esac
  check_env
  dir="$BACKUPS/$1"
  for f in web.dump identity.dump storage.tar.gz manifest; do
    [ -f "$dir/$f" ] || die "в наборе $1 нет $f"
  done
  # Одна транзакция на базу: сбой посередине не оставляет полубазу.
  PGPASSWORD=$WEB_DB_PASSWORD pg_restore --clean --if-exists --single-transaction --exit-on-error -U web -d web "$dir/web.dump"
  echo "backup: база web восстановлена из $1"
  PGPASSWORD=$IDENTITY_OWNER_PASSWORD pg_restore --clean --if-exists --single-transaction --exit-on-error -U identity_owner -d identity "$dir/identity.dump"
  echo "backup: база identity восстановлена из $1"
  find "$STORAGE" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  tar -xzf "$dir/storage.tar.gz" -C "$STORAGE"
  echo "backup: файлы восстановлены из $1"
}

[ $# -ge 1 ] || usage
cmd=$1
shift
case "$cmd" in
  cron) cmd_cron "$@" ;;
  now) cmd_now "$@" ;;
  restore) cmd_restore "$@" ;;
  *) usage ;;
esac
