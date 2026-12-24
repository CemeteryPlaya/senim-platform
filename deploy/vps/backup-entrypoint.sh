#!/bin/sh
# Резервные копии стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.6). Контейнер
# backup (postgres:17-alpine: pg_dump/pg_restore 17, busybox crond, tzdata); каталог копий — /backups, том файлов web —
# /storage. Базы — по TLS с проверкой сертификата Postgres по CA стенда. Пароли баз — только в файле PGPASSFILE (0600):
# не в аргументах процессов и не в строке crontab (строку задания видно в ps).
#
#   cron                  — пароли — в PGPASSFILE, crontab (0600) — с тегом и часовым поясом (у заданий crond нет окружения
#                           контейнера): в 03:00 по Алматы — now; затем crond -f. Вывод заданий — в stdout контейнера.
#                           SENIM_MODE контейнера (режим каталога; задан только в prod) — тоже в crontab.
#   now [строка …]        — набор backups/<ГГГГ-ММ-ДД-ЧЧММ>/ (0700, файлы 0600): web.dump, identity.dump (pg_dump -Fc),
#                           storage.tar.gz, manifest (время, tag= и строки-аргументы: тег и образы, с которыми работает
#                           стенд, пишет senim backup; без строки tag= — SENIM_TAG контейнера, без mode= — SENIM_MODE,
#                           если он задан: набор без mode= — стенда). Имя набора занимается атомарно (mkdir каталога
#                           .tmp-<имя>): два набора в одну минуту не сливаются. Хранятся 7 последних наборов; брошенные
#                           .tmp-* старше 2 часов удаляются.
#   restore <набор>       — обе базы и файлы целиком (edge, cron, web, mesh и identity остановлены — это делает senim
#                           restore). В базах остаётся ровно то, что в наборе: таблицы миграций новее набора удаляются.
set -eu

BACKUPS=/backups
STORAGE=/storage
KEEP=7
SCHEDULE='0 3 * * *'
CRONTAB=/etc/crontabs/root
SELF=/usr/local/bin/senim-backup.sh

export PGHOST=postgres PGPORT=5432 PGSSLMODE=verify-full PGSSLROOTCERT=/certs/ca.pem PGCONNECT_TIMEOUT=10
export PGPASSFILE=/run/senim-backup.pgpass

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

# Пароли — hex (tools/standinit): в PGPASSFILE без экранирования.
hex_or_die() {
  case "$2" in
    '' | *[!0-9a-f]*) die "$1: нужен hex-пароль из stand.vars" ;;
  esac
}

# Тег — имя тега Docker: подставляется в crontab без кавычек.
check_tag() {
  case "${SENIM_TAG:-}" in
    '' | *[!A-Za-z0-9._-]*) die "SENIM_TAG: нужен тег образов (буквы, цифры, . _ -)" ;;
  esac
}

# Режим каталога: пусто (стенд) или prod. Подставляется в crontab без кавычек; неизвестный — отказ, а не набор без метки.
check_mode() {
  case "${SENIM_MODE:-}" in
    '' | stand | prod) ;;
    *) die "SENIM_MODE: нужно stand или prod" ;;
  esac
}

# Пароли из окружения контейнера (старт контейнера, senim backup и restore) — в PGPASSFILE. Задание crond окружения
# контейнера не получает и берёт файл, записанный при старте.
setup_auth() {
  if [ -n "${WEB_DB_PASSWORD:-}${IDENTITY_OWNER_PASSWORD:-}" ]; then
    hex_or_die WEB_DB_PASSWORD "${WEB_DB_PASSWORD:-}"
    hex_or_die IDENTITY_OWNER_PASSWORD "${IDENTITY_OWNER_PASSWORD:-}"
    (
      umask 077
      printf '%s\n' "$PGHOST:$PGPORT:web:web:$WEB_DB_PASSWORD" \
        "$PGHOST:$PGPORT:identity:identity_owner:$IDENTITY_OWNER_PASSWORD" >"$PGPASSFILE"
    )
    chmod 0600 "$PGPASSFILE"
  fi
  [ -s "$PGPASSFILE" ] || die "нет паролей баз: ни WEB_DB_PASSWORD и IDENTITY_OWNER_PASSWORD в окружении, ни $PGPASSFILE"
}

set_tz() {
  if [ -n "${TZ:-}" ] && [ -f "/usr/share/zoneinfo/$TZ" ]; then
    ln -sf "/usr/share/zoneinfo/$TZ" /etc/localtime
  fi
}

cmd_cron() {
  [ $# -eq 0 ] || usage
  check_tag
  check_mode
  setup_auth
  set_tz
  mkdir -p "${CRONTAB%/*}"
  (
    umask 077
    printf '%s TZ=%s SENIM_TAG=%s%s /bin/sh %s now >/proc/1/fd/1 2>&1\n' "$SCHEDULE" "${TZ:-UTC}" "$SENIM_TAG" \
      "${SENIM_MODE:+ SENIM_MODE=$SENIM_MODE}" "$SELF" >"$CRONTAB"
  )
  chmod 0600 "$CRONTAB"
  echo "backup: cron — расписание «$SCHEDULE» ($(date '+%Z %z')), копии в $BACKUPS, хранится $KEEP"
  # -d 9: crond пишет в stderr только ошибки, без строки каждого задания.
  exec crond -f -d 9
}

# Имя набора — минута начала; каталог .tmp-<имя> — замок имени (mkdir атомарен). Набор этой минуты уже есть или его
# собирает другой процесс (ночной и senim backup разом) — ждём следующую минуту. Проверка готового набора — и после
# mkdir: иначе процесс, проверивший имя до чужого mv, занял бы освободившийся .tmp-<имя> и положил набор внутрь готового.
set_name() {
  i=0
  while :; do
    name=$(date '+%Y-%m-%d-%H%M')
    tmp="$BACKUPS/.tmp-$name"
    if [ ! -e "$BACKUPS/$name" ] && mkdir -m 0700 "$tmp" 2>/dev/null; then
      [ -e "$BACKUPS/$name" ] || return 0
      rmdir "$tmp"
    fi
    i=$((i + 1))
    [ "$i" -le 13 ] || die "набор $name уже есть или собирается"
    sleep 5
  done
}

# Брошенные каталоги .tmp-* (процесс убит SIGKILL, trap не сработал): набор собирается минуты, 2 часа — с запасом.
prune_tmp() {
  find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '.tmp-*' -mmin +120 -exec rm -rf {} +
}

# Хранятся KEEP последних наборов; SENIM_KEEP_SET (набор, который сейчас восстанавливает senim restore) не удаляется,
# вместо него — следующий по старшинству.
prune() {
  sets=$(find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]' | sort)
  count=$(printf '%s\n' "$sets" | grep -c . || true)
  extra=$((count - KEEP))
  [ "$extra" -gt 0 ] || return 0
  printf '%s\n' "$sets" | grep -v -x -F "$BACKUPS/${SENIM_KEEP_SET:-.}" | head -n "$extra" | while IFS= read -r old; do
    rm -rf "$old"
    echo "backup: удалён старый набор ${old##*/}"
  done
}

cmd_now() {
  check_tag
  check_mode
  setup_auth
  set_tz
  umask 077
  [ -d "$BACKUPS" ] || die "нет каталога $BACKUPS"
  chmod 0700 "$BACKUPS"
  prune_tmp
  set_name
  # Незаконченный набор не остаётся под именем набора (его не возьмут restore и счёт хранения).
  trap 'rm -rf "$tmp"' EXIT
  pg_dump -Fc -U web -d web -f "$tmp/web.dump"
  pg_dump -Fc -U identity_owner -d identity -f "$tmp/identity.dump"
  # .restore-* — распаковка restore (идущего или убитого), uploads — незавершённые загрузки: не файлы сайта.
  tar -czf "$tmp/storage.tar.gz" -C "$STORAGE" --exclude='./.restore-*' --exclude='./uploads' .
  {
    echo "time=$(date '+%Y-%m-%dT%H:%M:%S%z')"
    case " $* " in
      *" tag="*) ;;
      *) echo "tag=$SENIM_TAG" ;;
    esac
    case " $* " in
      *" mode="*) ;;
      *) [ -z "${SENIM_MODE:-}" ] || echo "mode=$SENIM_MODE" ;;
    esac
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

# Очистка базы перед восстановлением. pg_restore --clean удаляет только то, что есть в наборе: таблица более новой миграции
# пережила бы откат (и следующее обновление упало бы на её CREATE TABLE), а её внешний ключ сорвал бы сам откат. Поэтому
# удаляется всё содержимое схем, что бы там ни было. Остаются схема public с владельцем и правами (их ставит
# postgres/init) и расширения с их объектами.
clean_sql() {
  cat <<'EOF'
SET client_min_messages = warning;
DO $clean$
DECLARE
  obj record;
BEGIN
  FOR obj IN
    SELECT n.nspname FROM pg_namespace n
    WHERE n.nspname NOT IN ('public', 'information_schema') AND n.nspname !~ '^pg_'
      AND NOT EXISTS (SELECT FROM pg_depend e WHERE e.classid = 'pg_namespace'::regclass AND e.objid = n.oid AND e.deptype = 'e')
  LOOP
    EXECUTE format('DROP SCHEMA %I CASCADE', obj.nspname);
  END LOOP;
  -- Права по умолчанию (ALTER DEFAULT PRIVILEGES IN SCHEMA public) команды DROP не имеют: отзываются у каждого получателя.
  FOR obj IN
    SELECT DISTINCT
      CASE a.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' ELSE 'TYPES' END AS kind,
      CASE g.grantee WHEN 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END AS grantee
    FROM pg_default_acl a, aclexplode(a.defaclacl) g
    WHERE a.defaclnamespace = 'public'::regnamespace AND pg_get_userbyid(a.defaclrole) = current_user
  LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON %s FROM %s', obj.kind, obj.grantee);
  END LOOP;
  -- По одному: CASCADE уносит и другие объекты списка. e — часть расширения, i — часть другого объекта (последовательность
  -- столбца IDENTITY), удаляется вместе с ним; секционированная таблица так зависит от самой себя.
  LOOP
    SELECT i.type, i.identity INTO obj
    FROM pg_depend d, pg_identify_object(d.classid, d.objid, d.objsubid) i
    WHERE d.refclassid = 'pg_namespace'::regclass AND d.refobjid = 'public'::regnamespace
      AND d.classid NOT IN ('pg_extension'::regclass, 'pg_default_acl'::regclass)
      AND NOT EXISTS (
        SELECT FROM pg_depend e
        WHERE e.classid = d.classid AND e.objid = d.objid AND e.deptype IN ('e', 'i')
          AND (e.refclassid, e.refobjid) <> (d.classid, d.objid)
      )
    LIMIT 1;
    EXIT WHEN NOT FOUND;
    EXECUTE format('DROP %s %s CASCADE', obj.type, obj.identity);
  END LOOP;
END
$clean$;
EOF
}

# restore_db <роль> <база> — очистка и SQL набора одной транзакцией: сбой посередине оставляет прежние данные.
restore_db() {
  psql -X -q -o /dev/null -v ON_ERROR_STOP=1 --single-transaction -U "$1" -d "$2" -f "$work/clean.sql" -f "$work/$2.sql"
}

cmd_restore() {
  [ $# -eq 1 ] || usage
  case "$1" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]) ;;
    *) die "набор: имя вида ГГГГ-ММ-ДД-ЧЧММ (каталог в backups/), получено «$1»" ;;
  esac
  setup_auth
  dir="$BACKUPS/$1"
  for f in web.dump identity.dump storage.tar.gz manifest; do
    [ -f "$dir/$f" ] || die "в наборе $1 нет $f"
  done
  # Один restore за раз. Замок — на самом каталоге тома (виден из любого контейнера), снимается вместе с процессами restore.
  exec 9<"$STORAGE"
  flock -n 9 || die "другой restore ещё идёт, данные не тронуты"
  # SQL обоих дампов — сначала целиком в файлы (каталог 0700 во временном контейнере), а не конвейером в psql: в sh нет pipefail, и
  # оборванное чтение дампа выглядело бы концом SQL. Повреждённый набор — отказ, пока обе базы нетронуты.
  work=$(mktemp -d)
  new=""
  trap 'rm -rf "$work" ${new:+"$new"}' EXIT
  trap 'exit 130' INT TERM
  clean_sql >"$work/clean.sql"
  for db in web identity; do
    pg_restore -f "$work/$db.sql" "$dir/$db.dump" || die "набор $1: $db.dump не читается, данные не тронуты"
  done
  # Файлы — тоже до замены баз: распаковка в том же томе ловит и повреждённый архив, и нехватку места, а потом остаётся
  # переименование. Остаток убитого restore (замок свободен — живых нет) удаляется до распаковки: он занимает место.
  tar -tzf "$dir/storage.tar.gz" >/dev/null || die "набор $1: storage.tar.gz не читается, данные не тронуты"
  find "$STORAGE" -mindepth 1 -maxdepth 1 -name '.restore-*' -exec rm -rf {} +
  new=$(mktemp -d "$STORAGE/.restore-XXXXXX")
  tar -xzf "$dir/storage.tar.gz" -C "$new" || die "набор $1: storage.tar.gz не распакован (нет места?), данные не тронуты"
  restore_db web web
  echo "backup: база web восстановлена из $1"
  restore_db identity_owner identity
  echo "backup: база identity восстановлена из $1"
  find "$STORAGE" -mindepth 1 -maxdepth 1 ! -path "$new" -exec rm -rf {} +
  find "$new" -mindepth 1 -maxdepth 1 -exec mv -t "$STORAGE" {} +
  # Владелец и права корня тома — из набора: новый том принадлежит root, а web пишет от node.
  chown "$(stat -c %u:%g "$new")" "$STORAGE"
  chmod "$(stat -c %a "$new")" "$STORAGE"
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
