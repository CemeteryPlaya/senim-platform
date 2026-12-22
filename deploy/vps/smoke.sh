#!/bin/sh
# Дымовая проверка стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.1–5.6): весь путь
# senim install → init → up на этой машине, HTTPS за «Cloudflare» (самоподписанные Origin CA и CA origin pull с клиентским
# сертификатом), IP клиента, robots и HSTS, вход и заявки браузером (Playwright), повторные install и up, cron, копии и
# restore, часовой пояс, reseed (отказ без подтверждения, пересев с ним). В конце — всегда down -v и удаление каталога
# проверки.
#
# Запуск (контракт CI, .github/workflows/v2.yml, задача vps-smoke) — от root:
#   sudo -E env "PATH=$PATH" PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers SMOKE_BUILD=0 deploy/vps/smoke.sh
# На Windows (Git Bash, Docker Desktop) — без sudo: deploy/vps/smoke.sh
#   SMOKE_BUILD=1 (по умолчанию) — собрать пять образов senim/<имя>:local с меткой org.opencontainers.image.revision=local;
#   SMOKE_BUILD=0 — взять готовые с этими именами. Нужны Node и браузер chromium для npx playwright в apps/web.
# Порт проверки — только 127.0.0.1:8443; проект compose — senim-vps-smoke (не пересекается с dev-стендом и со стендом).
# Код выхода 0 — всё прошло; иначе 1 и имя проверки.
set -eu

# Домен стенда проверки: *.localhost резолвится в 127.0.0.1 и в браузере, и в Node (прокси клиентских сертификатов
# Playwright сам открывает соединение по имени хоста) — браузер приходит на edge с Host домена стенда, как через Cloudflare.
DOMAIN=stand.localhost
PORT=8443
CF_IP=203.0.113.7
FORGED_XFF=1.2.3.4
IMAGES="identity web web-migrate web-stand tools"
SMOKE_BUILD=${SMOKE_BUILD:-1}
export MSYS_NO_PATHCONV=1

WINDOWS=0
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) WINDOWS=1 ;;
esac

CHECK="подготовка"
step() {
  CHECK=$1
  echo
  echo "== $1"
}
ok() {
  echo "   ok: $*"
}
fail() {
  echo "smoke: ПРОВАЛ — $CHECK: $*" >&2
  exit 1
}

if [ "$WINDOWS" = 0 ] && [ "$(id -u)" != 0 ]; then
  fail "запустите от root (sudo -E env \"PATH=\$PATH\" … deploy/vps/smoke.sh): senim работает только от root"
fi
command -v node >/dev/null 2>&1 || fail "нужен Node (npx playwright в apps/web)"
# В Git Bash первым в PATH стоит openssl mingw64, который не пишет файлы ключей (OPENSSL_Uplink); msys-сборка работает.
OPENSSL=openssl
if [ "$WINDOWS" = 1 ] && [ -x /usr/bin/openssl ]; then
  OPENSSL=/usr/bin/openssl
fi
command -v "$OPENSSL" >/dev/null 2>&1 || fail "нужен openssl (сертификаты проверки)"
# Браузер и прокси клиентских сертификатов Playwright идут на стенд по имени: проверка до сборки, чтобы сбой имени не
# выглядел ошибкой стенда в сценарии Playwright.
addr=$(node -e 'require("dns").lookup(process.argv[1], { family: 4 }, (e, a) => { if (e) process.exit(1); console.log(a); })' \
  "$DOMAIN" 2>/dev/null) || addr=
[ "$addr" = 127.0.0.1 ] || fail "$DOMAIN не разрешается в 127.0.0.1 (получено «$addr»): на Linux *.localhost отвечает \
systemd-resolved или nss-myhostname; без них — строка «127.0.0.1 $DOMAIN» в /etc/hosts"

REPO=$(cd "$(dirname "$0")/../.." && pwd)
SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/senim-vps-smoke.XXXXXX")
if [ "$WINDOWS" = 1 ]; then
  REPO=$(cygpath -m "$REPO")
  SCRATCH=$(cygpath -m "$SCRATCH")
fi
PKI=$SCRATCH/pki
OUT=$SCRATCH/out
LOG=$SCRATCH/log
export SENIM_DIR="$SCRATCH/senim" SENIM_PULL=0 SENIM_HTTPS_BIND="127.0.0.1:$PORT" SENIM_TAG=local SENIM_IMAGE_PREFIX=senim
export COMPOSE_PROJECT_NAME=senim-vps-smoke
unset SENIM_CONFIRM CRON_SCHEDULE SENIM_DOMAIN 2>/dev/null || true

# Та же пара файлов, что у senim в режиме stand.
compose() {
  docker compose -p "$COMPOSE_PROJECT_NAME" --project-directory "$SENIM_DIR" -f "$SENIM_DIR/compose.yaml" \
    -f "$SENIM_DIR/compose.stand.yaml" --env-file "$SENIM_DIR/stand.vars" "$@"
}

# senim из каталога стенда — та копия, что разложил install (комплект образа tools); на Windows бит исполнения не переносится.
senim() {
  if [ "$WINDOWS" = 1 ]; then sh "$SENIM_DIR/senim" "$@"; else "$SENIM_DIR/senim" "$@"; fi
}

psql_web() {
  compose exec -T postgres psql -U postgres -d web -tA -c "$1"
}

# later_migration <начало> <конец> — изменения схемы, как у миграции новее набора копий, в обеих базах от их владельцев:
# новый тип и таблица с внешним ключом на таблицу из набора. BEGIN и ROLLBACK — только проверить, что проходит.
later_migration() {
  psql_web "$1; SET LOCAL ROLE web; CREATE TYPE \"SmokeLaterKind\" AS ENUM ('A');
    CREATE TABLE \"SmokeLater\" (\"userId\" TEXT NOT NULL REFERENCES \"User\"(\"id\"), \"kind\" \"SmokeLaterKind\" NOT NULL); $2" >/dev/null &&
    compose exec -T postgres psql -U postgres -d identity -tA -c "$1; SET LOCAL ROLE identity_owner;
      CREATE TABLE smoke_later (id bigint GENERATED ALWAYS AS IDENTITY, user_id uuid NOT NULL REFERENCES users(id)); $2" >/dev/null
}

stand_ready() {
  [ -f "$SENIM_DIR/compose.yaml" ] && [ -f "$SENIM_DIR/stand.vars" ]
}

cleanup() {
  status=$?
  trap - EXIT INT TERM
  set +e
  if [ "$status" -ne 0 ] && stand_ready; then
    echo
    echo "--- состояние и логи стенда"
    compose --profile seed ps -a
    compose --profile seed logs --no-color --tail 80
  fi
  echo
  echo "== уборка: down -v, каталог проверки"
  if stand_ready; then
    compose --profile seed down -v --remove-orphans
  fi
  # Файлы каталога принадлежат root (контейнеры) — удаляет контейнер.
  docker run --rm -v "$SCRATCH:/x" alpine:3.24 sh -c 'rm -rf /x/* /x/.[!.]* /x/..?*' >/dev/null 2>&1
  rm -rf "$SCRATCH"
  if [ -e "$SCRATCH" ]; then
    echo "smoke: каталог проверки $SCRATCH не удалён" >&2
  fi
  if [ "$status" -eq 0 ]; then
    echo "smoke: всё прошло"
    exit 0
  fi
  echo "smoke: ПРОВАЛ — $CHECK" >&2
  exit 1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# https_get <путь> [client|foreign|none] [заголовок: значение] — запрос к edge на 127.0.0.1:$PORT с SNI и Host стенда;
# печатает код, заголовки (строчными), пустую строку и тело; ошибка соединения — «ERROR <код>» и выход 3. Node, а не curl:
# curl в Git Bash (Schannel) не принимает клиентский сертификат PEM.
https_get() {
  node -e '
const [pki, path, who, extra, port, domain] = process.argv.slice(1);
const fs = require("fs");
const https = require("https");
const headers = { Host: domain };
if (extra) { const i = extra.indexOf(":"); headers[extra.slice(0, i).trim()] = extra.slice(i + 1).trim(); }
const opt = { host: "127.0.0.1", port: Number(port), path, method: "GET", headers, servername: domain,
  ca: fs.readFileSync(pki + "/origin-ca.pem"), timeout: 20000, agent: false };
if (who !== "none") { opt.cert = fs.readFileSync(pki + "/" + who + ".pem"); opt.key = fs.readFileSync(pki + "/" + who + "-key.pem"); }
const req = https.request(opt, (res) => {
  let body = "";
  res.setEncoding("utf8");
  res.on("data", (c) => { body += c; });
  res.on("end", () => {
    const h = Object.entries(res.headers).map(([k, v]) => k + ": " + v).join("\n");
    process.stdout.write(res.statusCode + "\n" + h + "\n\n" + body);
  });
});
req.on("timeout", () => req.destroy(new Error("timeout")));
req.on("error", (e) => { process.stdout.write("ERROR " + (e.code || e.message) + "\n"); process.exit(3); });
req.end();
' "$PKI" "$1" "${2:-client}" "${3:-}" "$PORT" "$DOMAIN"
}

playwright_step() {
  (cd "$REPO/apps/web" && SMOKE_DIR="$SCRATCH" SMOKE_STEP="$1" SMOKE_BASE_URL="https://$DOMAIN:$PORT" \
    npx playwright test -c playwright.vps-smoke.config.ts) || fail "сценарий Playwright, шаг $1"
}

request_ip() {
  psql_web "SELECT coalesce(ip, '') FROM \"AuditEvent\" WHERE action = 'request.created' AND \"entityId\" = '$1'"
}

request_exists() {
  [ "$(psql_web "SELECT count(*) FROM \"Request\" WHERE id = '$1'")" = 1 ]
}

id_of() {
  id=$(cat "$OUT/$1.id")
  case "$id" in
    '' | *[!a-z0-9]*) fail "номер черновика $1 — «$id»" ;;
  esac
  echo "$id"
}

file_mode() {
  stat -c %a "$1"
}

hash_of() {
  sha256sum "$1" | cut -d' ' -f1
}

# ── образы ─────────────────────────────────────────────────────────────────────
if [ "$SMOKE_BUILD" = 1 ]; then
  step "сборка образов senim/<имя>:local"
  build() {
    name=$1 file=$2 target=${3:-}
    echo "   $name"
    # shellcheck disable=SC2086 # --target только у образов web
    docker build -q -f "$REPO/$file" ${target:+--target "$target"} -t "senim/$name:local" \
      --label org.opencontainers.image.revision=local "$REPO" >/dev/null || fail "сборка $name"
  }
  build identity services/identity/Dockerfile
  build web apps/web/Dockerfile runner
  build web-migrate apps/web/Dockerfile migrate
  build web-stand apps/web/Dockerfile stand
  build tools deploy/vps/tools.Dockerfile
fi
step "образы senim/<имя>:local с ревизией local"
for name in $IMAGES; do
  rev=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "senim/$name:local" 2>/dev/null) ||
    fail "нет образа senim/$name:local (SMOKE_BUILD=1 соберёт)"
  [ "$rev" = local ] || fail "senim/$name:local: ревизия «$rev», ожидалась local"
done
ok "$IMAGES"

# ── сертификаты «Cloudflare» ───────────────────────────────────────────────────
step "сертификаты проверки: Origin CA, CA origin pull, клиентский сертификат"
mkdir -p "$PKI" "$OUT"
ca() {
  "$OPENSSL" req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj "/CN=$2" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$PKI/$1-key.pem" -out "$PKI/$1.pem" >/dev/null 2>&1 || fail "CA $1"
}
leaf() {
  "$OPENSSL" req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=$2" \
    -keyout "$PKI/$1-key.pem" -out "$PKI/$1.csr" >/dev/null 2>&1 || fail "запрос $1"
  printf '%s\n' "$4" >"$PKI/$1.ext"
  "$OPENSSL" x509 -req -in "$PKI/$1.csr" -CA "$PKI/$3.pem" -CAkey "$PKI/$3-key.pem" -set_serial "0x$("$OPENSSL" rand -hex 8)" \
    -days 2 -extfile "$PKI/$1.ext" -out "$PKI/$1.pem" >/dev/null 2>&1 || fail "сертификат $1"
}
ca origin-ca "smoke Origin CA"
leaf origin "$DOMAIN" origin-ca "basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:$DOMAIN,IP:127.0.0.1"
ca pull-ca "smoke origin pull CA"
leaf client "smoke origin pull client" pull-ca "basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth"
ca foreign-ca "smoke foreign CA"
leaf foreign "smoke foreign client" foreign-ca "basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth"
ok "в $PKI"

# ── install, init, up ──────────────────────────────────────────────────────────
step "senim install"
if [ "$WINDOWS" = 1 ]; then sh "$REPO/deploy/vps/senim" install; else "$REPO/deploy/vps/senim" install; fi
for f in senim compose.yaml compose.stand.yaml compose.prod.yaml envoy/edge.yaml envoy/edge-entrypoint.sh envoy/mesh.yaml envoy/healthcheck.sh backup-entrypoint.sh postgres-entrypoint.sh; do
  [ -f "$SENIM_DIR/$f" ] || fail "install не положил $f"
done
for f in tools.Dockerfile tools-entrypoint.sh smoke.sh stand.vars stand.vars.example stand.vars.prod.example; do
  [ ! -e "$SENIM_DIR/$f" ] || fail "install положил лишний $f"
done
if [ "$WINDOWS" = 0 ]; then
  [ -x "$SENIM_DIR/senim" ] || fail "senim в каталоге стенда не исполняемый"
  [ "$(file_mode "$SENIM_DIR")" = 700 ] || fail "каталог стенда — $(file_mode "$SENIM_DIR"), ожидалось 700"
fi
ok "комплект в $SENIM_DIR"

step "senim init $DOMAIN"
senim init "$DOMAIN"
[ -f "$SENIM_DIR/stand.vars" ] || fail "нет stand.vars"
[ "$(cat "$SENIM_DIR/mode")" = stand ] || fail "init не записал режим stand в файл mode"
[ ! -e "$SENIM_DIR/secrets" ] || fail "init стенда создал secrets/"
if [ "$WINDOWS" = 0 ]; then
  [ "$(file_mode "$SENIM_DIR/stand.vars")" = 600 ] || fail "stand.vars — $(file_mode "$SENIM_DIR/stand.vars"), ожидалось 600"
fi
if senim init "$DOMAIN" >"$LOG" 2>&1; then
  fail "повторный init не отказал"
fi
ok "stand.vars, certs/, postgres/init/, nats/; повторный init — отказ"
cp "$PKI/origin.pem" "$SENIM_DIR/tls/origin.pem"
cp "$PKI/origin-key.pem" "$SENIM_DIR/tls/origin-key.pem"
cp "$PKI/pull-ca.pem" "$SENIM_DIR/tls/origin-pull-ca.pem"

step "senim up (первый: сид в пустую базу)"
senim up
if [ "$WINDOWS" = 0 ]; then
  [ "$(file_mode "$SENIM_DIR/tls/origin-key.pem")" = 640 ] || fail "tls/origin-key.pem — $(file_mode "$SENIM_DIR/tls/origin-key.pem"), ожидалось 640"
  [ "$(stat -c %g "$SENIM_DIR/tls/origin-key.pem")" = 101 ] || fail "группа tls/origin-key.pem — не 101 (Envoy)"
  [ "$(file_mode "$SENIM_DIR/mode")" = 444 ] || fail "mode — $(file_mode "$SENIM_DIR/mode"), ожидалось 444"
fi
[ "$(cat "$SENIM_DIR/mode")" = stand ] || fail "режим каталога (файл mode) — «$(cat "$SENIM_DIR/mode")», ожидался stand"
[ "$(grep -c '^SENIM_MODE=stand$' "$SENIM_DIR/stand.vars")" = 1 ] || fail "в stand.vars нет одной строки SENIM_MODE=stand"
ok "стенд поднят"

step "память стенда (docker stats)"
# shellcheck disable=SC2046 # список контейнеров — словами
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(compose ps -q) | tee "$LOG"
awk '{ v = $2; u = v; sub(/[0-9.]+/, "", u); sub(/[A-Za-z]+$/, "", v);
       m = (u == "GiB") ? v * 1024 : (u == "KiB") ? v / 1024 : (u == "B") ? v / 1048576 : v; s += m }
     END { printf "   сумма: %.0f MiB\n", s }' "$LOG"

step "журналы контейнеров — json-file с ротацией 3 × 10m"
for id in $(compose ps -q); do
  conf=$(docker inspect -f '{{.Name}} {{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}} {{index .HostConfig.LogConfig.Config "max-file"}}' "$id")
  case "$conf" in
    *" json-file 10m 3") ;;
    *) fail "журнал без ротации: $conf" ;;
  esac
done
ok "у всех $(compose ps -q | wc -l | tr -d ' ') контейнеров"

# ── HTTPS за «Cloudflare» ──────────────────────────────────────────────────────
step "HTTPS: GET / с клиентским сертификатом origin pull и Host $DOMAIN — 200"
https_get / client >"$LOG" || fail "$(head -n 1 "$LOG")"
[ "$(head -n 1 "$LOG")" = 200 ] || fail "код $(head -n 1 "$LOG")"
ok 200

step "HTTPS: без клиентского сертификата — TLS отклонён"
if https_get / none >"$LOG"; then fail "ответ $(head -n 1 "$LOG") без клиентского сертификата"; fi
ok "$(head -n 1 "$LOG")"

step "HTTPS: клиентский сертификат чужого CA — TLS отклонён"
if https_get / foreign >"$LOG"; then fail "ответ $(head -n 1 "$LOG") с сертификатом чужого CA"; fi
ok "$(head -n 1 "$LOG")"

step "robots.txt — Disallow: /; Strict-Transport-Security от web проходит"
https_get /robots.txt >"$LOG" || fail "$(head -n 1 "$LOG")"
[ "$(head -n 1 "$LOG")" = 200 ] || fail "robots.txt: код $(head -n 1 "$LOG")"
tr -d '\r' <"$LOG" | grep -qx 'Disallow: /' || fail "в robots.txt нет «Disallow: /»"
https_get / >"$LOG" || fail "$(head -n 1 "$LOG")"
grep -qi '^strict-transport-security: max-age=' "$LOG" || fail "нет Strict-Transport-Security в ответе"
ok "$(grep -i '^strict-transport-security:' "$LOG")"

step "edge: чужой Host (другая зона Cloudflare) с клиентским сертификатом — 421, в web не идёт"
https_get / client "Host: evil.example" >"$LOG" || fail "$(head -n 1 "$LOG")"
[ "$(head -n 1 "$LOG")" = 421 ] || fail "Host evil.example — код $(head -n 1 "$LOG")"
# X-Frame-Options ставит только web (next.config.ts): его нет — ответ edge.
if grep -qi '^x-frame-options:' "$LOG"; then fail "ответ пришёл от web"; fi
ok 421

step "edge: заголовки x-envoy-* клиента не действуют (запрос внешний)"
https_get / client "x-envoy-upstream-rq-timeout-ms: 1" >"$LOG" || fail "$(head -n 1 "$LOG")"
[ "$(head -n 1 "$LOG")" = 200 ] || fail "с x-envoy-upstream-rq-timeout-ms: 1 — код $(head -n 1 "$LOG")"
ok 200

# ── браузер: вход, черновики, IP клиента ───────────────────────────────────────
step "браузер: вход засеянного покупателя по коду, черновики с CF-Connecting-IP и X-Forwarded-For"
playwright_step first
CF_ID=$(id_of cf)
XFF_ID=$(id_of xff)
ok "черновики $CF_ID, $XFF_ID"

step "IP клиента: CF-Connecting-IP $CF_IP + X-Forwarded-For $FORGED_XFF → $CF_IP"
ip=$(request_ip "$CF_ID")
[ "$ip" = "$CF_IP" ] || fail "в request.created ip «$ip»"
ok "$ip"

step "IP клиента: только X-Forwarded-For $FORGED_XFF → адрес соединения"
ip=$(request_ip "$XFF_ID")
[ -n "$ip" ] || fail "ip пуст"
[ "$ip" != "$FORGED_XFF" ] || fail "web записал подложенный X-Forwarded-For"
case "$ip" in *,*) fail "ip «$ip» — не одно значение" ;; esac
ok "$ip"

# ── повторные install и up ─────────────────────────────────────────────────────
step "senim install ещё раз — stand.vars прежний"
before=$(hash_of "$SENIM_DIR/stand.vars")
senim install >"$LOG" 2>&1 || { cat "$LOG"; fail "install"; }
[ "$(hash_of "$SENIM_DIR/stand.vars")" = "$before" ] || fail "stand.vars изменился"
ok "sha256 $before"

step "senim up ещё раз — копия перед обновлением, заявка на месте, без пересева"
count=$(psql_web 'SELECT count(*) FROM "Request"')
users=$(psql_web 'SELECT count(*) FROM "User"')
senim up >"$LOG" 2>&1 || { cat "$LOG"; fail "up"; }
cat "$LOG"
grep -q "откат: SENIM_TAG=local" "$LOG" || fail "up не напечатал ревизию для отката"
request_exists "$CF_ID" || fail "черновик $CF_ID пропал"
[ "$(psql_web 'SELECT count(*) FROM "Request"')" = "$count" ] || fail "число заявок изменилось — сид пересеял?"
[ "$(psql_web 'SELECT count(*) FROM "User"')" = "$users" ] || fail "число людей изменилось — сид пересеял?"
ok "заявок $count, людей $users"

step "senim memo — памятка с адресом стенда"
senim memo >"$LOG" 2>&1 || { cat "$LOG"; fail "memo"; }
grep -q "https://$DOMAIN" "$LOG" || { cat "$LOG"; fail "в памятке нет https://$DOMAIN"; }
ok "$(grep -c . "$LOG") строк"

step "stand.vars без обязательной переменной compose — отказ senim с её именем"
cp "$SENIM_DIR/stand.vars" "$SCRATCH/stand.vars.full"
# Запись в тот же файл: права и владелец stand.vars остаются.
grep -v '^WEB_CRON_SECRET=' "$SCRATCH/stand.vars.full" >"$SENIM_DIR/stand.vars"
if senim logs web >"$LOG" 2>&1; then missing_ok=0; else missing_ok=1; fi
cat "$SCRATCH/stand.vars.full" >"$SENIM_DIR/stand.vars"
rm -f "$SCRATCH/stand.vars.full"
[ "$missing_ok" = 1 ] || fail "senim отработал без WEB_CRON_SECRET"
grep -q "нет: WEB_CRON_SECRET — комплект новее stand.vars" "$LOG" || { cat "$LOG"; fail "нет понятного отказа"; }
ok "$(cat "$LOG")"

# ── фоновые задачи и часовой пояс ──────────────────────────────────────────────
step "cron: CRON_SCHEDULE='* * * * *' — в логе 200 не позже 70 с"
CRON_SCHEDULE='* * * * *' compose up -d --no-deps --force-recreate --wait cron
found=0
i=0
while [ "$i" -lt 14 ]; do
  if senim logs cron 2>/dev/null | grep -q 'cron: GET http://web:3000/api/cron/run — 200'; then
    found=1
    break
  fi
  sleep 5
  i=$((i + 1))
done
[ "$found" = 1 ] || { senim logs cron; fail "нет строки с кодом 200"; }
senim logs cron 2>/dev/null | grep 'cron: GET' | tail -n 1
secret=$(sed -n 's/^WEB_CRON_SECRET=//p' "$SENIM_DIR/stand.vars")
if senim logs cron 2>/dev/null | grep -qF "$secret"; then fail "секрет крона в логах"; fi
ok "200, секрета в логах нет"

step "часовой пояс cron и backup — +05 (Asia/Almaty)"
for svc in cron backup; do
  tz=$(compose exec -T "$svc" date +%z)
  [ "$tz" = "+0500" ] || fail "$svc: date +%z — $tz"
  echo "   $svc: $(compose exec -T "$svc" date)"
done
ok "+0500"

step "crontab cron и backup — без секрета и паролей (они в файлах 0600)"
web_pw=$(sed -n 's/^WEB_DB_PASSWORD=//p' "$SENIM_DIR/stand.vars")
identity_pw=$(sed -n 's/^IDENTITY_OWNER_PASSWORD=//p' "$SENIM_DIR/stand.vars")
[ -n "$secret" ] && [ -n "$web_pw" ] && [ -n "$identity_pw" ] || fail "нет значений в stand.vars"
for svc in cron backup; do
  compose exec -T "$svc" cat /etc/crontabs/root >"$LOG" || fail "$svc: нет crontab"
  sed "s/^/   $svc: /" "$LOG"
  for value in "$secret" "$web_pw" "$identity_pw"; do
    if grep -qF "$value" "$LOG"; then fail "$svc: секрет в crontab"; fi
  done
done
compose exec -T cron cat /etc/crontabs/root | grep -q -- ' -timeout 90s ' || fail "cron: в crontab нет -timeout 90s (больше maxDuration маршрута)"
[ "$(compose exec -T cron stat -c %a /run/senim-cron.secret)" = 600 ] || fail "cron: /run/senim-cron.secret не 600"
[ "$(compose exec -T backup stat -c %a /run/senim-backup.pgpass)" = 600 ] || fail "backup: /run/senim-backup.pgpass не 600"
ok "секретов в crontab нет; файлы секретов — 600"

step "ночное задание backup — строкой crontab, без окружения контейнера (пароли из PGPASSFILE)"
job=$(compose exec -T backup cat /etc/crontabs/root | cut -d' ' -f6- | sed 's#>/proc/1/fd/1 2>&1##')
compose exec -T backup env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin sh -c "$job" >"$LOG" 2>&1 ||
  { cat "$LOG"; fail "задание crontab"; }
NIGHT=$(sed -n 's/^backup: .* набор \([0-9-]*\) готов$/\1/p' "$LOG")
[ -n "$NIGHT" ] && [ -s "$SENIM_DIR/backups/$NIGHT/web.dump" ] || { cat "$LOG"; fail "набор не появился"; }
grep -q '^tag=local$' "$SENIM_DIR/backups/$NIGHT/manifest" || fail "manifest ночного набора: нет tag=local"
ok "набор $NIGHT"

# ── копии и restore ────────────────────────────────────────────────────────────
step "senim backup — набор и ревизии образов в manifest"
senim backup >"$LOG" 2>&1 || { cat "$LOG"; fail "backup"; }
cat "$LOG"
SET=$(sed -n 's/^senim: набор копий: //p' "$LOG" | tail -n 1)
[ -n "$SET" ] || fail "имя набора не напечатано"
SET_DIR=$SENIM_DIR/backups/$SET
for f in web.dump identity.dump storage.tar.gz manifest; do
  [ -s "$SET_DIR/$f" ] || fail "в наборе $SET нет $f"
done
for name in $IMAGES; do
  grep -q "^image $name revision=local id=sha256:[0-9a-f]\{64\}$" "$SET_DIR/manifest" || fail "manifest: нет ревизии local образа $name"
done
grep -q '^tag=local$' "$SET_DIR/manifest" || fail "manifest: нет tag=local"
grep -q '^mode=stand$' "$SET_DIR/manifest" || fail "manifest: нет mode=stand"
# Id — образа работающего контейнера, а не тега: при откате тег и данные расходятся.
for pair in web:web tools:cron identity:identity; do
  running=$(docker inspect -f '{{.Image}}' "$(compose ps -q "${pair#*:}")")
  grep -q "^image ${pair%%:*} revision=local id=$running$" "$SET_DIR/manifest" ||
    fail "manifest: образ ${pair%%:*} — не тот, с которым работает ${pair#*:} ($running)"
done
if [ "$WINDOWS" = 0 ]; then
  [ "$(file_mode "$SET_DIR")" = 700 ] || fail "набор — $(file_mode "$SET_DIR"), ожидалось 700"
  for f in "$SET_DIR"/*; do
    [ "$(file_mode "$f")" = 600 ] || fail "${f##*/} — $(file_mode "$f"), ожидалось 600"
  done
fi
sed 's/^/   /' "$SET_DIR/manifest"
ok "набор $SET"

step "браузер: вторая заявка после копии"
playwright_step second
SECOND_ID=$(id_of second)
request_exists "$SECOND_ID" || fail "черновика $SECOND_ID нет в базе"
ok "черновик $SECOND_ID"

step "обе базы: миграция новее набора"
later_migration BEGIN COMMIT || fail "миграция не прошла"
ok "таблицы SmokeLater и smoke_later ссылаются на людей"

step "senim restore $SET — вторая заявка исчезла, первая на месте, сайт отвечает"
senim restore "$SET" >"$LOG.restore" 2>&1 || { cat "$LOG.restore"; fail "restore"; }
if request_exists "$SECOND_ID"; then fail "черновик $SECOND_ID остался после restore"; fi
request_exists "$CF_ID" || fail "черновика $CF_ID нет после restore"
https_get / >"$LOG" || fail "$(head -n 1 "$LOG")"
[ "$(head -n 1 "$LOG")" = 200 ] || fail "после restore код $(head -n 1 "$LOG")"
ok "в базе — $CF_ID, без $SECOND_ID; / — 200"

step "после отката та же миграция проходит снова: в базах только то, что в наборе"
later_migration BEGIN ROLLBACK || fail "миграция новее набора пережила restore — следующее обновление упало бы на ней"
ok "обе базы принимают миграцию"

step "senim restore — страховочный набор до восстановления"
SAFE=$(sed -n 's/^senim: восстановлено из набора .*; вернуть как было — .*SENIM_TAG=local .*senim restore \([0-9-]*\)$/\1/p' "$LOG.restore")
[ -n "$SAFE" ] && [ "$SAFE" != "$SET" ] && [ -s "$SENIM_DIR/backups/$SAFE/web.dump" ] || { cat "$LOG.restore"; fail "нет страховочного набора"; }
ok "набор $SAFE"

step "браузер: после restore — «Мои заявки»"
playwright_step after-restore
ok "черновик на месте, второго нет"

# ── пересев ────────────────────────────────────────────────────────────────────
step "senim reseed без подтверждения — отказ"
if senim reseed </dev/null >"$LOG" 2>&1; then fail "reseed без подтверждения выполнился"; fi
grep -q "пересев отменён" "$LOG" || { cat "$LOG"; fail "нет понятного отказа"; }
if SENIM_CONFIRM=other.example.kz senim reseed </dev/null >"$LOG" 2>&1; then fail "reseed с чужим доменом выполнился"; fi
request_exists "$CF_ID" || fail "данные стенда изменились"
ok "$(cat "$LOG")"

step "senim reseed с подтверждением доменом — черновики стёрты, сид заново"
SENIM_CONFIRM=$DOMAIN senim reseed </dev/null >"$LOG" 2>&1 || { cat "$LOG"; fail "reseed"; }
grep -q "стенд пересеян; вернуть как было — .*SENIM_TAG=local .*senim restore [0-9-]*$" "$LOG" ||
  { cat "$LOG"; fail "нет строки «стенд пересеян» со страховочным набором"; }
if request_exists "$CF_ID"; then fail "черновик $CF_ID остался после пересева"; fi
[ "$(psql_web 'SELECT count(*) FROM "Request"')" = 34 ] || fail "заявок после пересева — $(psql_web 'SELECT count(*) FROM "Request"'), нужно 34"
ok "заявок 34, людей $(psql_web 'SELECT count(*) FROM "User"')"
