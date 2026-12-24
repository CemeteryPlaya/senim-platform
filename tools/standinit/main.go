// Команда standinit готовит секреты и TLS Postgres каталога на VPS — стенда или боевого (спеки
// docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.2 и 5.2.1, и 2026-12-17-prod-launch-design.md, 4.4):
//
//	standinit vars [-prod] -domain <домен> -out <каталог стенда>
//	    stand.vars (0600) и postgres/init/01-web.sql; отказ, если хотя бы один уже есть. С -prod — боевой набор:
//	    SENIM_MODE=prod, без секретов 2FA сида и лимитов кодов, данные владельца — пустыми строками.
//	standinit postgres-cert -certs <каталог certs> [-days 1825]
//	    postgres.pem и postgres-key.pem (SAN postgres) от ca.pem и ca-key.pem стенда (их выпускает devcerts).
//
// Порядок вызовов — init в образе tools (deploy/vps): vars → devcerts → postgres-cert → dbinit → natsconf.
// Форматы секретов — по строгим проверкам APP_ENV staging и prod: pkg/config (Secret, Distinct),
// pkg/natsx, pkg/pii, services/identity/internal/config.go, apps/web/src/platform/env.ts.
package main

import (
	"crypto/rand"
	"encoding/base32"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/CemeteryPlaya/senim-platform/pkg/tlsx"
	"github.com/CemeteryPlaya/senim-platform/tools/services"
)

const (
	varsFile        = "stand.vars"
	webSQLPath      = "postgres/init/01-web.sql"
	defaultCertDays = 1825 // 5 лет: стенд живёт до боевого запуска (спека 5.2)
	secretBytes     = 32
	totpBytes       = 20
	imagePrefix     = "ghcr.io/cemeteryplaya/senim-platform"
	cronSchedule    = "*/10 * * * *"
	piiKID          = "k1"
)

// identityLimits — лимиты кодов identity, щедрые, как в deploy/compose/dev.vars (спека 5.2.1):
// сотрудники PayLink входят под одними засеянными номерами десятки раз в час. В staging это
// разрешено (requireNotWeaker — только prod). Совпадение с dev.vars проверяет тест.
var identityLimits = []kv{
	{"IDENTITY_OTP_PHONE_HOURLY_LIMIT", "200"},
	{"IDENTITY_OTP_PHONE_DAILY_LIMIT", "1000"},
	{"IDENTITY_OTP_PHONE_COOLDOWN", "1s"},
	{"IDENTITY_OTP_DAILY_GLOBAL_LIMIT", "100000"},
	{"IDENTITY_OTP_DAILY_PREFIX_LIMIT", "100000"},
	{"IDENTITY_EMAIL_CODE_HOURLY_LIMIT", "200"},
	{"IDENTITY_EMAIL_CODE_DAILY_LIMIT", "1000"},
	{"IDENTITY_EMAIL_CODE_COOLDOWN", "1s"},
	{"IDENTITY_OTP_IP_HOURLY_LIMIT", "100000"},
	{"IDENTITY_OTP_VERIFY_PHONE_DAILY_LIMIT", "100000"},
	{"IDENTITY_OTP_VERIFY_IP_HOURLY_LIMIT", "100000"},
	{"IDENTITY_EMAIL_VERIFY_DAILY_LIMIT", "100000"},
}

var errUsage = errors.New(`usage:
  standinit vars [-prod] -domain <домен> -out <каталог стенда>
  standinit postgres-cert -certs <каталог certs> [-days 1825]`)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "standinit:", err)
		if errors.Is(err, errUsage) {
			os.Exit(2)
		}
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return errUsage
	}
	set := flag.NewFlagSet("standinit "+args[0], flag.ContinueOnError)
	switch args[0] {
	case "vars":
		domain := set.String("domain", "", "домен стенда, например stand.example.kz")
		out := set.String("out", "", "каталог стенда")
		prod := set.Bool("prod", false, "боевой режим")
		if err := parse(set, args[1:]); err != nil {
			return err
		}
		if *out == "" {
			return fmt.Errorf("-out обязателен: %w", errUsage)
		}
		return runVars(*domain, filepath.Clean(*out), *prod)
	case "postgres-cert":
		certs := set.String("certs", "", "каталог certs с ca.pem и ca-key.pem")
		days := set.Int("days", defaultCertDays, "срок сертификата, дней")
		if err := parse(set, args[1:]); err != nil {
			return err
		}
		if *certs == "" {
			return fmt.Errorf("-certs обязателен: %w", errUsage)
		}
		return runPostgresCert(filepath.Clean(*certs), *days)
	default:
		return fmt.Errorf("неизвестная команда %q: %w", args[0], errUsage)
	}
}

func parse(set *flag.FlagSet, args []string) error {
	if err := set.Parse(args); err != nil {
		return fmt.Errorf("%w: %w", err, errUsage)
	}
	if set.NArg() > 0 {
		return fmt.Errorf("лишние аргументы %q: %w", set.Args(), errUsage)
	}
	return nil
}

// domainRe — метки DNS через точку: a-z, цифры, дефис не по краям, до 63 символов в метке.
var domainRe = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// validateDomain принимает только имя хоста в нижнем регистре, не короче двух меток: без
// схемы, пути, порта и точки в конце; последняя метка не из одних цифр (не IP-адрес).
// Домен попадает в APP_URL (https://<домен>) и в проверку здоровья через Cloudflare.
func validateDomain(d string) error {
	if d == "" {
		return errors.New("-domain обязателен: домен стенда, например stand.example.kz")
	}
	labels := strings.Split(d, ".")
	last := labels[len(labels)-1]
	if len(d) > 253 || !domainRe.MatchString(d) || strings.Trim(last, "0123456789") == "" {
		return fmt.Errorf("домен %q: нужно имя хоста в нижнем регистре (например stand.example.kz), без схемы, пути и порта", d)
	}
	return nil
}

type kv struct{ key, value string }

type section struct {
	comment string
	vars    []kv
}

// secrets выдаёт случайные значения; первая ошибка crypto/rand запоминается.
type secrets struct{ err error }

func (s *secrets) bytes(n int) []byte {
	b := make([]byte, n)
	if s.err == nil {
		_, s.err = rand.Read(b)
	}
	return b
}

// hex — 32 байта в hex: пароли баз подставляются в адрес подключения без экранирования
// ('/' и '+' из base64 ломают разбор), dbinit отвергает ', \ и перевод строки.
func (s *secrets) hex() string { return hex.EncodeToString(s.bytes(secretBytes)) }

// base64 — std-base64 ровно 32 байт: pkg/config Secret (staging), web base64Key, pii KEK.
func (s *secrets) base64() string { return base64.StdEncoding.EncodeToString(s.bytes(secretBytes)) }

// totp — секрет 2FA засеянного оператора и админа: base32 без '=' от 20 байт (RFC 4226/6238).
func (s *secrets) totp() string {
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(s.bytes(totpBytes))
}

// ownerSections — данные владельца в боевом режиме: пустые строки, их заполняет он сам; пока пусто, senim up называет
// каждую (deploy/vps/senim, check_prod). Без SMSC_SENDER он только предупреждает: SMS уйдут от имени по умолчанию.
var ownerSections = []section{
	{"SMSC.kz — SMS с кодом входа и о событиях сделки: ключ API (личный кабинет, раздел API) и имя отправителя (можно оставить пустым). Заполняет владелец.", []kv{
		{"SMSC_API_KEY", ""},
		{"SMSC_SENDER", ""},
	}},
	{"Провайдер кода почты в identity. mock в prod запрещён. Заполняет владелец.", []kv{
		{"IDENTITY_EMAIL_PROVIDER", ""},
	}},
	{"Отзывы и портфолио сделок: true или false. Выключенный флаг — явное false, пустая строка останавливает senim up.", []kv{
		{"FEATURE_REVIEWS", ""},
		{"FEATURE_DEAL_PORTFOLIO", ""},
	}},
}

// generate строит содержимое stand.vars: все ключи deploy/compose/dev.vars, кроме MINIO_*,
// плюс ключи стенда (спека 5.2.1). Все секреты — из crypto/rand, попарно различны. prod — без секретов 2FA сида и без
// лимитов кодов (в prod — умолчания identity), с пустыми данными владельца.
func generate(domain string, prod bool) ([]section, error) {
	mode := "stand"
	if prod {
		mode = "prod"
	}
	var s secrets
	var db, nats []kv
	for _, name := range services.Go {
		u := strings.ToUpper(name)
		db = append(db, kv{u + "_OWNER_PASSWORD", s.hex()}, kv{u + "_APP_PASSWORD", s.hex()})
		nats = append(nats, kv{u + "_NATS_PASSWORD", s.base64()})
	}
	res := []section{
		{"Пароли ролей баз Go-сервисов (tools/dbinit): hex 32 байт.", db},
		{"Пароли учётных записей NATS (tools/natsconf, ADR-012): std-base64 32 байт (pkg/natsx).", nats},
		{"Postgres и база web: hex 32 байт. WEB_DB_PASSWORD совпадает с postgres/init/01-web.sql.", []kv{
			{"POSTGRES_PASSWORD", s.hex()},
			{"WEB_DB_PASSWORD", s.hex()},
		}},
		{"web: ключи ПДн — std-base64 ровно 32 байт; подпись ссылок на файлы и секрет крона — hex 32 байт.", []kv{
			{"WEB_PII_ENCRYPTION_KEY", s.base64()},
			{"WEB_PII_HASH_KEY", s.base64()},
			{"WEB_FILE_URL_SECRET", s.hex()},
			{"WEB_CRON_SECRET", s.hex()},
		}},
		{"Телеметрия не отправляется (вне dev допустимо пусто или https://).", []kv{
			{"OTEL_EXPORTER_OTLP_ENDPOINT", ""},
		}},
		{"identity: ключи — std-base64 ровно 32 байт; KEK ПДн — kid:base64; kid подписи — случайный.", []kv{
			{"IDENTITY_OTP_HMAC_KEY", s.base64()},
			{"IDENTITY_TOKEN_SIGNING_KEY", s.base64()},
			{"IDENTITY_TOKEN_KID", mode + "-" + hex.EncodeToString(s.bytes(4))},
			{"IDENTITY_PII_KEKS", piiKID + ":" + s.base64()},
			{"IDENTITY_PII_KEK_CURRENT", piiKID},
			{"IDENTITY_PII_INDEX_KEY", s.base64()},
		}},
		{"Каталог: режим (тот же, что в файле mode; не менять), домен, образы, расписание крона.", []kv{
			{"SENIM_MODE", mode},
			{"SENIM_DOMAIN", domain},
			{"SENIM_TAG", "main"},
			{"SENIM_IMAGE_PREFIX", imagePrefix},
			{"CRON_SCHEDULE", cronSchedule},
		}},
	}
	if prod {
		res = append(res, ownerSections...)
	} else {
		res = append(res,
			section{"Лимиты кодов identity — щедрые, как в dev.vars: засеянные номера входят десятки раз в час.", identityLimits},
			section{"Код входа: mock — на экране, SMS не уходят; smsc — настоящие SMS через SMSC.kz (docs/deploy/vps.md, раздел 11): нужен ключ API, имя отправителя можно оставить пустым.", []kv{
				{"IDENTITY_OTP_PROVIDER", "mock"},
				{"SMSC_API_KEY", ""},
				{"SMSC_SENDER", ""},
			}},
			section{"Секреты 2FA засеянных оператора и админа: base32 без '=', 20 байт.", []kv{
				{"STAND_OPERATOR_TOTP_SECRET", s.totp()},
				{"STAND_ADMIN_TOTP_SECRET", s.totp()},
			}})
	}
	if s.err != nil {
		return nil, fmt.Errorf("случайные байты: %w", s.err)
	}
	return res, nil
}

func render(sections []section) []byte {
	var b strings.Builder
	b.WriteString("# Секреты каталога на VPS. Сгенерировано tools/standinit (senim init). Не коммитить и не пересылать.\n")
	b.WriteString("# Права 600, root; в контейнеры не монтируется: docker compose читает файл через --env-file.\n")
	b.WriteString("# Оболочкой не исполняется (в CRON_SCHEDULE есть '*'): значения без кавычек, KEY=value.\n")
	for _, sec := range sections {
		fmt.Fprintf(&b, "\n# %s\n", sec.comment)
		for _, v := range sec.vars {
			fmt.Fprintf(&b, "%s=%s\n", v.key, v.value)
		}
	}
	return []byte(b.String())
}

// webSQL — база web и её роль-владелец (как deploy/compose/postgres/init/01-web.sql, но с
// паролем стенда). Пароль — hex, кавычек в нём нет.
func webSQL(password string) []byte {
	return []byte(`-- База web стенда на VPS. Сгенерировано tools/standinit вместе с stand.vars; не править руками.
-- Пароль роли web — WEB_DB_PASSWORD из stand.vars. Роль web — владелец своей базы: миграции Prisma идут ею.
\set ON_ERROR_STOP on
CREATE ROLE web LOGIN PASSWORD '` + password + `' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE DATABASE web OWNER web;
REVOKE ALL ON DATABASE web FROM PUBLIC;
GRANT CONNECT ON DATABASE web TO web;
\connect web
ALTER SCHEMA public OWNER TO web;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
`)
}

// runVars пишет stand.vars и 01-web.sql. Если хотя бы один файл уже есть, ничего не
// пишет и не создаёт: повторный init не перезаписывает ключи (сбой посередине init —
// переименовать каталог целиком и повторить).
func runVars(domain, out string, prod bool) error {
	if err := validateDomain(domain); err != nil {
		return err
	}
	varsPath, sqlPath := filepath.Join(out, varsFile), filepath.Join(out, filepath.FromSlash(webSQLPath))
	for _, p := range []string{varsPath, sqlPath} {
		if err := mustNotExist(p); err != nil {
			return fmt.Errorf("%w: init выполняется один раз; чтобы начать заново, переименуйте каталог целиком и сохраните stand.vars — в нём ключи к данным", err)
		}
	}
	sections, err := generate(domain, prod)
	if err != nil {
		return err
	}
	var password string
	for _, sec := range sections {
		for _, v := range sec.vars {
			if v.key == "WEB_DB_PASSWORD" {
				password = v.value
			}
		}
	}
	if err := os.MkdirAll(out, 0o700); err != nil {
		return err
	}
	// MkdirAll не меняет права существующего каталога, а install создаёт его раньше через
	// docker run -v (0755). Закрытый каталог — то, что держит в секрете 01-web.sql и ключи
	// в certs (0644: их читают процессы контейнеров не от root).
	if err := os.Chmod(out, 0o700); err != nil { //nolint:gosec // G302: это каталог, ему нужен x
		return err
	}
	// Каталог init читает процесс postgres контейнера (не root): 0755 и файл 0644 внутри
	// каталога стенда 0700.
	if err := os.MkdirAll(filepath.Dir(sqlPath), 0o755); err != nil { //nolint:gosec // G301: каталог читает процесс postgres контейнера
		return err
	}
	if err := writeNew(varsPath, render(sections), 0o600); err != nil {
		return err
	}
	if err := writeNew(sqlPath, webSQL(password), 0o644); err != nil {
		return err
	}
	fmt.Printf("standinit: %s и %s в %s\n", varsFile, webSQLPath, out)
	return nil
}

// runPostgresCert выпускает сертификат Postgres (SAN postgres) от CA стенда в dir. Уже
// выпущенный не перезаписывает.
func runPostgresCert(dir string, days int) error {
	if days < 1 {
		return errors.New("-days должен быть не меньше 1")
	}
	caCert, err := os.ReadFile(filepath.Join(dir, "ca.pem"))
	if err != nil {
		return fmt.Errorf("CA стенда (сначала devcerts): %w", err)
	}
	caKey, err := os.ReadFile(filepath.Join(dir, "ca-key.pem"))
	if err != nil {
		return fmt.Errorf("CA стенда (сначала devcerts): %w", err)
	}
	certPath, keyPath := filepath.Join(dir, "postgres.pem"), filepath.Join(dir, "postgres-key.pem")
	for _, p := range []string{certPath, keyPath} {
		if err := mustNotExist(p); err != nil {
			return err
		}
	}
	cert, key, err := tlsx.Issue(caCert, caKey, "postgres", []string{"postgres"}, time.Duration(days)*24*time.Hour)
	if err != nil {
		return err
	}
	if err := writeNew(certPath, cert, 0o644); err != nil {
		return err
	}
	// 0644, как ключи devcerts: каталог certs закрыт (0700), а контейнер Postgres при старте
	// копирует ключ во внутренний путь с владельцем postgres и 0600 (спека 5.2).
	if err := writeNew(keyPath, key, 0o644); err != nil {
		return err
	}
	fmt.Printf("standinit: postgres.pem и postgres-key.pem в %s\n", dir)
	return nil
}

func mustNotExist(path string) error {
	_, err := os.Lstat(path)
	switch {
	case err == nil:
		return fmt.Errorf("%s уже есть", path)
	case errors.Is(err, fs.ErrNotExist):
		return nil
	default:
		return err
	}
}

// writeNew создаёт файл, которого ещё нет (O_EXCL), и выставляет права без учёта umask.
func writeNew(path string, data []byte, mode os.FileMode) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Chmod(path, mode)
}
