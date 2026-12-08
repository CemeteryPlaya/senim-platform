#!/bin/sh
# Команды образа tools стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.2 и 5.5).
# Каталог стенда монтируется в /out; install и init выполняются от root.
#
#   install        — комплект /bundle (compose.yaml, senim, envoy/, скрипты) в /out; не трогает stand.vars, certs/,
#                    tls/, backups/, postgres/, nats/. Повторный install переписывает только изменившиеся файлы комплекта.
#   init <домен>   — один раз: stand.vars, certs/ (CA senim-stand-ca, 5 лет, и Postgres), postgres/init/00-roles.sql и
#                    01-web.sql, nats/nats.conf. Уже инициализированный каталог — отказ, ничего не перезаписывается.
#                    Сбой посередине — удалить каталог стенда целиком и повторить.
#   cron           — контейнер cron: CRON_SECRET — в файл /run/senim-cron.secret (0600), crontab — с CRON_SCHEDULE, без
#                    секрета (у заданий crond нет окружения контейнера, а строку задания видно в ps), затем crond -f.
#                    Код ответа и время — в stdout процесса 1.
#   cron-job <адрес> — одно задание (его вызывает crontab): GET адреса с Authorization: Bearer <секрет из файла>.
set -eu

OUT=/out
BUNDLE=/bundle
STAND_CA=senim-stand-ca
CERT_DAYS=1825
CRON_URL=http://web:3000/api/cron/run
CRONTAB=/etc/crontabs/root
CRON_SECRET_FILE=/run/senim-cron.secret

die() {
  echo "tools: $*" >&2
  exit 1
}

usage() {
  cat >&2 <<'EOF'
usage:
  install
  init <домен>
  cron
EOF
  exit 2
}

# Файлы и каталоги стенда, которые install не трогает: секреты, сертификаты, данные и сгенерированные конфиги.
protected() {
  case "$1" in
    stand.vars | certs | tls | backups | postgres | nats) return 0 ;;
  esac
  return 1
}

cmd_install() {
  [ $# -eq 0 ] || usage
  [ -d "$OUT" ] || die "нет каталога $OUT: смонтируйте каталог стенда (-v <каталог>:/out)"
  chmod 0700 "$OUT"
  for src in "$BUNDLE"/*; do
    name=${src##*/}
    if protected "$name"; then
      continue
    fi
    # Файлы — поштучно, неизменившиеся не переписываются: они смонтированы в контейнеры поштучно (bind-mount файла),
    # а замена файла на Docker Desktop отрывает такой mount у работающего контейнера.
    (cd "$BUNDLE" && find "$name" -type f) | while IFS= read -r rel; do
      if cmp -s "$BUNDLE/$rel" "$OUT/$rel"; then
        continue
      fi
      mkdir -p "$(dirname "$OUT/$rel")"
      cp "$BUNDLE/$rel" "$OUT/$rel"
      echo "tools: install — $rel"
    done
  done
}

cmd_init() {
  [ $# -eq 1 ] || usage
  domain=$1
  [ -d "$OUT" ] || die "нет каталога $OUT: смонтируйте каталог стенда (-v <каталог>:/out)"
  for f in stand.vars certs/ca.pem certs/ca-key.pem postgres/init/00-roles.sql postgres/init/01-web.sql nats/nats.conf; do
    if [ -e "$OUT/$f" ]; then
      die "init: $f уже есть — стенд уже инициализирован, ничего не перезаписано (после сбоя init удалите каталог стенда целиком и повторите)"
    fi
  done
  standinit vars -domain "$domain" -out "$OUT"
  devcerts -out "$OUT/certs" -ca-name "$STAND_CA" -days "$CERT_DAYS"
  standinit postgres-cert -certs "$OUT/certs" -days "$CERT_DAYS"
  dbinit -vars "$OUT/stand.vars" -out "$OUT/postgres/init/00-roles.sql"
  mkdir -p "$OUT/nats"
  natsconf -vars "$OUT/stand.vars" -out "$OUT/nats/nats.conf"
  echo "tools: init — стенд $domain готов: stand.vars, certs/, postgres/init/, nats/nats.conf"
}

# Расписание crontab: пять полей из цифр и * / , - (значение попадает в crontab как есть).
valid_schedule() {
  case "$1" in
    *[!0-9*/,\ -]*) return 1 ;;
  esac
  set -f
  # shellcheck disable=SC2086 # разбиение на поля — нарочно
  set -- $1
  set +f
  [ $# -eq 5 ]
}

cmd_cron() {
  [ $# -eq 0 ] || usage
  secret=${CRON_SECRET:-}
  schedule=${CRON_SCHEDULE:-*/10 * * * *}
  # Секрет — hex (standinit): подставляется в crontab без кавычек и экранирования.
  case "$secret" in
    '' | *[!0-9a-f]*) die "CRON_SECRET: нужен hex-секрет (WEB_CRON_SECRET из stand.vars)" ;;
  esac
  valid_schedule "$schedule" || die "CRON_SCHEDULE: нужно пять полей cron из цифр и * / , - (например */10 * * * *), получено «$schedule»"
  # Часовой пояс заданий — тот же, что у контейнера (TZ, пакет tzdata), даже если crond не передаст окружение.
  if [ -n "${TZ:-}" ] && [ -f "/usr/share/zoneinfo/$TZ" ]; then
    ln -sf "/usr/share/zoneinfo/$TZ" /etc/localtime
  fi
  mkdir -p "${CRONTAB%/*}"
  (
    umask 077
    printf '%s\n' "$secret" >"$CRON_SECRET_FILE"
    printf '%s /usr/local/bin/tools-entrypoint.sh cron-job %s >/proc/1/fd/1 2>&1\n' "$schedule" "$CRON_URL" >"$CRONTAB"
  )
  chmod 0600 "$CRON_SECRET_FILE" "$CRONTAB"
  echo "tools: cron — расписание «$schedule», задание GET $CRON_URL"
  # -d 9: crond пишет в stderr только ошибки, без строки каждого задания.
  exec crond -f -d 9
}

cmd_cron_job() {
  [ $# -eq 1 ] || usage
  url=$1
  secret=$(cat "$CRON_SECRET_FILE") || die "нет $CRON_SECRET_FILE (его пишет команда cron)"
  # -S печатает строку статуса ответа (и при ошибке HTTP): из неё — код.
  code=$(wget -S -q -O /dev/null -T 600 --header "Authorization: Bearer $secret" "$url" 2>&1 | sed -n 's/^ *HTTP\/[0-9.]* \([0-9][0-9]*\).*/\1/p' | tail -n 1) || true
  echo "$(date '+%Y-%m-%d %H:%M:%S %z') cron: GET $url — ${code:-нет ответа}"
}

[ $# -ge 1 ] || usage
cmd=$1
shift
case "$cmd" in
  install) cmd_install "$@" ;;
  init) cmd_init "$@" ;;
  cron) cmd_cron "$@" ;;
  cron-job) cmd_cron_job "$@" ;;
  *) usage ;;
esac
