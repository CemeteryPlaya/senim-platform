# syntax=docker/dockerfile:1
# Образ tools стенда на VPS (спека docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.2 и 5.5):
# devcerts, natsconf, dbinit, standinit, cronping (задание cron), crond, комплект файлов стенда в /bundle. Команды — install,
# init [--prod] <домен>, cron (deploy/vps/tools-entrypoint.sh), от root. Контекст сборки — корень репозитория:
#   docker build -f deploy/vps/tools.Dockerfile .

# Тот же патч, что toolchain в go.mod (тест tools/services: TestDockerfilesUseToolchain).
FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY pkg ./pkg
COPY gen ./gen
COPY tools ./tools
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/ ./tools/devcerts ./tools/natsconf ./tools/dbinit ./tools/standinit ./tools/cronping

# Комплект стенда: deploy/vps без файлов самого образа, секретов-образцов и дымовой проверки (её запускают из репозитория);
# mesh.yaml и healthcheck.sh Envoy — копией из dev-стенда (mesh стенда и dev не расходятся). Права — явно: сборка на
# Windows не переносит бит исполнения.
FROM alpine:3.24 AS bundle
COPY deploy/vps/ /bundle/
COPY deploy/compose/envoy/mesh.yaml deploy/compose/envoy/healthcheck.sh /bundle/envoy/
RUN rm -f /bundle/tools.Dockerfile /bundle/tools-entrypoint.sh /bundle/smoke.sh /bundle/stand.vars /bundle/stand.vars.example /bundle/stand.vars.prod.example \
 && find /bundle -type d -exec chmod 0755 {} + \
 && find /bundle -type f -exec chmod 0644 {} + \
 && find /bundle -type f \( -name '*.sh' -o -name senim \) -exec chmod 0755 {} +

FROM alpine:3.24
# tzdata — иначе busybox и cronping молча берут UTC (TZ=Asia/Almaty у cron). Запрос задания cron — cronping (Go), не
# wget: заголовок с секретом ставится в процессе и не попадает в argv (его видно в ps хоста).
# apk upgrade: снимок alpine отстаёт от исправлений ветки (busybox, openssl, zlib) — скан образа падает на critical.
RUN apk upgrade --no-cache && apk add --no-cache tzdata
COPY --from=build /out/ /usr/local/bin/
COPY --from=bundle /bundle /bundle
COPY --chmod=0755 deploy/vps/tools-entrypoint.sh /usr/local/bin/tools-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/tools-entrypoint.sh"]
