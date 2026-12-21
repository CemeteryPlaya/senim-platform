#!/bin/sh
# Команды образа tools стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.2 и 5.5).
# Каталог стенда монтируется в /out; install и init выполняются от root.
#
#   install        — комплект /bundle (файлы compose, senim, envoy/, скрипты) в /out; не трогает stand.vars, mode, certs/,
#                    tls/, secrets/, backups/, postgres/, nats/. Повторный install заменяет только изменившиеся файлы
#                    комплекта (новый файл рядом и mv); файлы, которых больше нет в комплекте, не удаляет. Порядок: сначала прочие
#                    файлы, затем senim, последним compose.yaml.
#   init [--prod] <домен> — один раз: stand.vars, mode (режим каталога: stand, с --prod — prod; 0444), certs/ (CA
#                    senim-stand-ca, 5 лет, и Postgres), postgres/init/00-roles.sql и 01-web.sql, nats/nats.conf; с --prod —
#                    ещё пустой secrets/sigex/ (сертификат и ключ SIGEX кладёт владелец). Уже инициализированный каталог —
#                    отказ, ничего не перезаписывается. Сбой посередине — переименовать каталог стенда и повторить.
#   cron           — контейнер cron: CRON_SECRET — в файл /run/senim-cron.secret (0600), crontab — с CRON_SCHEDULE, без
#                    секрета (у заданий crond нет окружения контейнера, а строку задания видно в ps), затем crond -f.
#                    Задание — cronping (tools/cronping): GET с Authorization: Bearer <секрет из файла>; заголовок
#                    ставится в процессе, секрета нет ни в argv, ни в выводе; таймаут 90 с — больше maxDuration
#                    маршрута (60 с). Код ответа и время — в stdout процесса 1.
set -eu

OUT=/out
BUNDLE=/bundle
STAND_CA=senim-stand-ca
CERT_DAYS=1825
CRON_URL=http://web:3000/api/cron/run
CRONTAB=/etc/crontabs/root
CRON_SECRET_FILE=/run/senim-cron.secret
# Дольше maxDuration маршрута (60 с, apps/web/src/app/api/cron/run/route.ts): прогон до предела — ответ, а не «нет ответа».
CRON_TIMEOUT=90s

die() {
  echo "tools: $*" >&2
  exit 1
}

usage() {
  cat >&2 <<'EOF'
usage:
  install
  init [--prod] <домен>
  cron
EOF
  exit 2
}

# Файлы и каталоги стенда, которые install не трогает: секреты, сертификаты, данные и сгенерированные конфиги.
protected() {
  case "$1" in
    stand.vars | mode | certs | tls | secrets | backups | postgres | nats) return 0 ;;
  esac
  return 1
}

# Файлы — поштучно. Неизменившиеся не трогаются: они смонтированы в контейнеры поштучно (bind-mount файла), а замена
# файла отрывает такой mount у работающего контейнера. Изменившийся — новый файл рядом и mv (атомарно, новый inode):
# работающий senim дочитывает свой старый текст, а контейнеры с этим файлом senim up пересоздаёт (senim.bundle).
install_file() {
  if cmp -s "$BUNDLE/$1" "$OUT/$1"; then
    return 0
  fi
  mkdir -p "$(dirname "$OUT/$1")"
  cp "$BUNDLE/$1" "$OUT/$1.new"
  mv -f "$OUT/$1.new" "$OUT/$1"
  echo "tools: install — $1"
}

cmd_install() {
  [ $# -eq 0 ] || usage
  [ -d "$OUT" ] || die "нет каталога $OUT: смонтируйте каталог стенда (-v <каталог>:/out)"
  chmod 0700 "$OUT"
  for src in "$BUNDLE"/*; do
    name=${src##*/}
    if protected "$name" || [ "$name" = senim ] || [ "$name" = compose.yaml ]; then
      continue
    fi
    (cd "$BUNDLE" && find "$name" -type f) | while IFS= read -r rel; do
      install_file "$rel"
    done
  done
  # Прерванный install оставляет рабочую пару: senim старше режимов — со своим compose.yaml (стенд в нём целиком), новый —
  # с уже лежащим compose.<режим>.yaml. Наоборот нельзя: прежний senim с новым compose.yaml поднял бы стенд без его ключей.
  install_file senim
  install_file compose.yaml
}

cmd_init() {
  mode=stand
  if [ "${1:-}" = --prod ]; then
    mode=prod
    shift
  fi
  [ $# -eq 1 ] || usage
  domain=$1
  [ -d "$OUT" ] || die "нет каталога $OUT: смонтируйте каталог стенда (-v <каталог>:/out)"
  for f in stand.vars mode certs/ca.pem certs/ca-key.pem postgres/init/00-roles.sql postgres/init/01-web.sql nats/nats.conf; do
    if [ -e "$OUT/$f" ]; then
      die "init: $f уже есть — стенд уже инициализирован, ничего не перезаписано (после сбоя init переименуйте каталог целиком, например в /opt/senim.old, и повторите установку комплекта и init; stand.vars сохраните — в нём ключи к данным)"
    fi
  done
  # Режим — в двух местах, senim их сверяет: SENIM_MODE в stand.vars и файл mode. Сначала vars: на неверном домене он
  # отказывает, ничего не создав, и init можно повторить.
  if [ "$mode" = prod ]; then
    standinit vars -prod -domain "$domain" -out "$OUT"
  else
    standinit vars -domain "$domain" -out "$OUT"
  fi
  echo "$mode" >"$OUT/mode"
  chmod 0444 "$OUT/mode"
  if [ "$mode" = prod ]; then
    mkdir -p "$OUT/secrets/sigex"
    chmod 0700 "$OUT/secrets" "$OUT/secrets/sigex"
  fi
  devcerts -out "$OUT/certs" -ca-name "$STAND_CA" -days "$CERT_DAYS"
  standinit postgres-cert -certs "$OUT/certs" -days "$CERT_DAYS"
  dbinit -vars "$OUT/stand.vars" -out "$OUT/postgres/init/00-roles.sql"
  mkdir -p "$OUT/nats"
  natsconf -vars "$OUT/stand.vars" -out "$OUT/nats/nats.conf"
  echo "tools: init — каталог $domain (режим $mode) готов: stand.vars, mode, certs/, postgres/init/, nats/nats.conf"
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
    printf '%s /usr/local/bin/cronping -secret-file %s -timeout %s %s >/proc/1/fd/1 2>&1\n' "$schedule" "$CRON_SECRET_FILE" "$CRON_TIMEOUT" "$CRON_URL" >"$CRONTAB"
  )
  chmod 0600 "$CRON_SECRET_FILE" "$CRONTAB"
  echo "tools: cron — расписание «$schedule», задание GET $CRON_URL"
  # -d 9: crond пишет в stderr только ошибки, без строки каждого задания.
  exec crond -f -d 9
}

[ $# -ge 1 ] || usage
cmd=$1
shift
case "$cmd" in
  install) cmd_install "$@" ;;
  init) cmd_init "$@" ;;
  cron) cmd_cron "$@" ;;
  *) usage ;;
esac
