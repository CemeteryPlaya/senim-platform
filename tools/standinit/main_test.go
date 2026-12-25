package main

import (
	"bufio"
	"bytes"
	"crypto/x509"
	"encoding/base32"
	"encoding/base64"
	"encoding/pem"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CemeteryPlaya/senim-platform/pkg/config"
	"github.com/CemeteryPlaya/senim-platform/pkg/natsx"
	"github.com/CemeteryPlaya/senim-platform/pkg/pii"
	"github.com/CemeteryPlaya/senim-platform/pkg/tlsx"
	"github.com/CemeteryPlaya/senim-platform/tools/services"
)

const root = "../.."

// readVars разбирает файл переменных так же, как dbinit и natsconf (KEY=value, # — комментарий),
// и требует, чтобы ключ не повторялся.
func readVars(t *testing.T, path string) (map[string]string, []string) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	vars := map[string]string{}
	var order []string
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			t.Fatalf("%s: строка без '=': %q", path, line)
		}
		if _, dup := vars[k]; dup {
			t.Fatalf("%s: ключ %s повторяется", path, k)
		}
		vars[k] = v
		order = append(order, k)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	return vars, order
}

// modes — режимы каталога: у каждого свой набор переменных, образец и файл compose.
var modes = []string{"stand", "prod"}

// Данные владельца (спеки 2026-12-17-prod-launch-design.md, 4.4, и 2026-12-23-fields-photos-smsc-design.md, 4.4): ownerKeys —
// строки, которые init --prod пишет пустыми; requiredOwnerKeys — без них senim up отказывает (имя отправителя SMS может
// остаться пустым).
var (
	ownerKeys         = []string{"SMSC_API_KEY", "SMSC_SENDER", "IDENTITY_EMAIL_PROVIDER", "FEATURE_REVIEWS", "FEATURE_DEAL_PORTFOLIO"}
	requiredOwnerKeys = []string{"SMSC_API_KEY", "IDENTITY_EMAIL_PROVIDER", "FEATURE_REVIEWS", "FEATURE_DEAL_PORTFOLIO"}
)

func varsArgs(mode, domain, dir string) []string {
	args := []string{"vars"}
	if mode == "prod" {
		args = append(args, "-prod")
	}
	return append(args, "-domain", domain, "-out", dir)
}

func genVars(t *testing.T, mode string) (dir string, vars map[string]string) {
	t.Helper()
	dir = t.TempDir()
	if err := run(varsArgs(mode, "stand.example.kz", dir)); err != nil {
		t.Fatal(err)
	}
	vars, _ = readVars(t, filepath.Join(dir, varsFile))
	return dir, vars
}

func decodeExact(t *testing.T, key, v string, decode func(string) ([]byte, error), n int) []byte {
	t.Helper()
	b, err := decode(v)
	if err != nil {
		t.Errorf("%s: не декодируется: %v", key, err)
		return nil
	}
	if len(b) != n {
		t.Errorf("%s: %d байт, нужно %d", key, len(b), n)
	}
	return b
}

var (
	hexRe    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	base32Re = regexp.MustCompile(`^[A-Z2-7]{32}$`)
	limitRe  = regexp.MustCompile(`^IDENTITY_(OTP|EMAIL)_.*_(LIMIT|COOLDOWN)$`)
)

// Каждый ключ stand.vars — по таблице спеки 5.2.1; секреты попарно различны (по байтам,
// как pkg/config Distinct); набор ключей — dev.vars без MINIO_* плюс ключи стенда. В prod — без секретов 2FA сида и лимитов
// кодов, с пустыми ключами владельца; на стенде код входа — мок, ключ и имя SMSC пусты.
func TestVarsFormats(t *testing.T) {
	for _, mode := range modes {
		t.Run(mode, func(t *testing.T) { testVarsFormats(t, mode) })
	}
}

func testVarsFormats(t *testing.T, mode string) {
	_, vars := genVars(t, mode)
	dev, _ := readVars(t, filepath.Join(root, "deploy", "compose", "dev.vars"))

	dbPasswords := []string{"POSTGRES_PASSWORD", "WEB_DB_PASSWORD"}
	var natsPasswords []string
	for _, s := range services.Go {
		u := strings.ToUpper(s)
		dbPasswords = append(dbPasswords, u+"_OWNER_PASSWORD", u+"_APP_PASSWORD")
		natsPasswords = append(natsPasswords, u+"_NATS_PASSWORD")
	}
	base64Keys := []string{
		"WEB_PII_ENCRYPTION_KEY", "WEB_PII_HASH_KEY", "IDENTITY_TOKEN_SIGNING_KEY",
		"IDENTITY_OTP_HMAC_KEY", "IDENTITY_PII_INDEX_KEY",
	}
	hexSecrets := []string{"WEB_FILE_URL_SECRET", "WEB_CRON_SECRET"}
	var totp []string
	if mode == "stand" {
		totp = []string{"STAND_OPERATOR_TOTP_SECRET", "STAND_ADMIN_TOTP_SECRET"}
	}

	secrets := map[string][]byte{}
	for _, k := range dbPasswords {
		v := vars[k]
		if !hexRe.MatchString(v) {
			t.Errorf("%s: не hex 32 байт", k)
			continue
		}
		// Пароль подставляется в адрес подключения как есть.
		dsn := "postgres://u:" + v + "@h:5432/d"
		u, err := url.Parse(dsn)
		if err != nil {
			t.Errorf("%s: адрес не разбирается: %v", k, err)
			continue
		}
		if p, _ := u.User.Password(); p != v || url.PathEscape(v) != v {
			t.Errorf("%s: пароль искажается в адресе", k)
		}
		secrets[k] = []byte(v)
	}
	for _, k := range append(slices.Clone(natsPasswords), base64Keys...) {
		secrets[k] = decodeExact(t, k, vars[k], base64.StdEncoding.DecodeString, 32)
	}
	for _, k := range hexSecrets {
		if !hexRe.MatchString(vars[k]) {
			t.Errorf("%s: не hex 32 байт", k)
		}
		secrets[k] = []byte(vars[k])
	}
	kid, kek, ok := strings.Cut(vars["IDENTITY_PII_KEKS"], ":")
	if !ok || kid != "k1" {
		t.Errorf("IDENTITY_PII_KEKS: ожидалось k1:<base64>")
	}
	secrets["IDENTITY_PII_KEKS"] = decodeExact(t, "IDENTITY_PII_KEKS", kek, base64.StdEncoding.DecodeString, 32)
	if vars["IDENTITY_PII_KEK_CURRENT"] != "k1" {
		t.Errorf("IDENTITY_PII_KEK_CURRENT = %q", vars["IDENTITY_PII_KEK_CURRENT"])
	}
	for _, k := range totp {
		if !base32Re.MatchString(vars[k]) {
			t.Errorf("%s: не base32 без '=' от 20 байт", k)
		}
		secrets[k] = decodeExact(t, k, vars[k], base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString, 20)
	}
	if !regexp.MustCompile(`^[a-z0-9-]{1,32}$`).MatchString(vars["IDENTITY_TOKEN_KID"]) {
		t.Errorf("IDENTITY_TOKEN_KID = %q", vars["IDENTITY_TOKEN_KID"])
	}

	// Попарно различны: сравниваются строки и байты (pkg/config сравнивает оба прочтения).
	keys := make([]string, 0, len(secrets))
	for k := range secrets {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	for i, a := range keys {
		for _, b := range keys[i+1:] {
			if vars[a] == vars[b] || bytes.Equal(secrets[a], secrets[b]) {
				t.Errorf("%s и %s совпадают", a, b)
			}
		}
	}

	fixed := map[string]string{
		"SENIM_MODE":                  mode,
		"OTEL_EXPORTER_OTLP_ENDPOINT": "",
		"SENIM_DOMAIN":                "stand.example.kz",
		"SENIM_TAG":                   "main",
		"SENIM_IMAGE_PREFIX":          "ghcr.io/cemeteryplaya/senim-platform",
		"CRON_SCHEDULE":               "*/10 * * * *",
	}
	limits := 0
	for k, v := range dev {
		if limitRe.MatchString(k) {
			limits++
			if mode == "stand" {
				fixed[k] = v
			}
		}
	}
	if limits != 12 {
		t.Fatalf("лимитов identity в dev.vars: %d, ожидалось 12", limits)
	}
	switch mode {
	case "prod":
		for _, k := range ownerKeys {
			fixed[k] = ""
		}
	case "stand":
		fixed["IDENTITY_OTP_PROVIDER"] = "mock"
		fixed["SMSC_API_KEY"] = ""
		fixed["SMSC_SENDER"] = ""
	}
	for k, want := range fixed {
		if got, ok := vars[k]; !ok || got != want {
			t.Errorf("%s = %q, ожидалось %q", k, got, want)
		}
	}

	// Набор ключей: dev.vars без MINIO_* плюс ключи стенда — ни больше ни меньше.
	want := append([]string{"SENIM_MODE", "SENIM_DOMAIN", "SENIM_TAG", "SENIM_IMAGE_PREFIX", "CRON_SCHEDULE"}, totp...)
	switch mode {
	case "prod":
		want = append(want, ownerKeys...)
	case "stand":
		want = append(want, "IDENTITY_OTP_PROVIDER", "SMSC_API_KEY", "SMSC_SENDER")
	}
	for k := range dev {
		if !strings.HasPrefix(k, "MINIO_") && (mode == "stand" || !limitRe.MatchString(k)) {
			want = append(want, k)
		}
	}
	got := make([]string, 0, len(vars))
	for k := range vars {
		got = append(got, k)
	}
	slices.Sort(want)
	slices.Sort(got)
	if !slices.Equal(got, want) {
		t.Errorf("ключи stand.vars:\n%v\nожидались:\n%v", got, want)
	}

	// Каждый ключ проверен форматом выше (или фиксированным значением).
	checked := map[string]bool{"IDENTITY_PII_KEKS": true, "IDENTITY_PII_KEK_CURRENT": true, "IDENTITY_TOKEN_KID": true}
	for k := range secrets {
		checked[k] = true
	}
	for k := range fixed {
		checked[k] = true
	}
	for k := range vars {
		if !checked[k] {
			t.Errorf("%s: формат не проверен тестом", k)
		}
	}
}

// Боевой набор без секретов сида и щедрых лимитов: с ними web и identity при APP_ENV=prod не стартуют.
func TestProdVarsOmitStandSecrets(t *testing.T) {
	dir, vars := genVars(t, "prod")
	for k := range vars {
		if strings.HasPrefix(k, "STAND_") || limitRe.MatchString(k) {
			t.Errorf("%s: в боевом stand.vars не нужен", k)
		}
	}
	if got := readFile(t, filepath.Join(dir, varsFile)); strings.Contains(got, "STAND_") {
		t.Error("в боевом stand.vars упомянуты STAND_*")
	}
}

// Пусты ровно пять ключей владельца — и адрес телеметрии, который пуст в обоих режимах. Рядом с флагами сказано, что
// выключенный флаг — явный false.
func TestProdVarsEmptyOwnerKeys(t *testing.T) {
	dir, vars := genVars(t, "prod")
	var got []string
	for k, v := range vars {
		if v == "" && k != "OTEL_EXPORTER_OTLP_ENDPOINT" {
			got = append(got, k)
		}
	}
	want := slices.Clone(ownerKeys)
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("пустые ключи:\n%v\nожидались:\n%v", got, want)
	}
	flagNote := regexp.MustCompile(`(?m)^#.*false.*\n(#.*\n)*FEATURE_REVIEWS=\nFEATURE_DEAL_PORTFOLIO=$`)
	for name, text := range map[string]string{
		varsFile:                  readFile(t, filepath.Join(dir, varsFile)),
		"stand.vars.prod.example": readFile(t, filepath.Join(root, "deploy", "vps", "stand.vars.prod.example")),
	} {
		if !flagNote.MatchString(text) {
			t.Errorf("%s: перед флагами нет комментария о явном false", name)
		}
	}
}

// Сгенерированный stand.vars проходит строгие проверки APP_ENV режима (staging или prod) теми же загрузчиками,
// что у сервисов (pkg/config, pkg/natsx, pkg/pii): DSN с verify-full и паролем из файла, пароли
// NATS, ключи identity и их попарное различие. Переменные названы так, как их передаёт compose.
func TestVarsPassStrictLoaders(t *testing.T) {
	for mode, appEnv := range map[string]config.AppEnv{"stand": config.Staging, "prod": config.Prod} {
		t.Run(mode, func(t *testing.T) { testVarsPassStrictLoaders(t, mode, appEnv) })
	}
}

func testVarsPassStrictLoaders(t *testing.T, mode string, appEnv config.AppEnv) {
	dir, vars := genVars(t, mode)
	caCert, _, err := tlsx.NewCA("senim-stand-ca", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	caPath := filepath.Join(dir, "ca.pem")
	writeFile(t, caPath, caCert)
	for _, svc := range services.Go {
		u := strings.ToUpper(svc)
		env := map[string]string{
			"APP_ENV":                     string(appEnv),
			"OTEL_EXPORTER_OTLP_ENDPOINT": vars["OTEL_EXPORTER_OTLP_ENDPOINT"],
			"NATS_URL":                    "tls://nats:4222",
			"NATS_USER":                   svc,
			"NATS_PASSWORD":               vars[u+"_NATS_PASSWORD"],
		}
		for _, role := range []string{"owner", "app"} {
			env[u+"_"+strings.ToUpper(role)+"_DSN"] = "postgres://" + svc + "_" + role + ":" + vars[u+"_"+strings.ToUpper(role)+"_PASSWORD"] +
				"@postgres:5432/" + svc + "?sslmode=verify-full&sslrootcert=" + url.QueryEscape(caPath)
		}
		if svc == "identity" {
			for _, k := range []string{"IDENTITY_OTP_HMAC_KEY", "IDENTITY_TOKEN_SIGNING_KEY"} {
				env[k] = vars[k]
			}
			for _, k := range []string{"PII_KEKS", "PII_KEK_CURRENT", "PII_INDEX_KEY"} {
				env[k] = vars["IDENTITY_"+k]
			}
		}
		l := config.NewLoader(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
		if l.Env() != appEnv {
			t.Fatalf("APP_ENV не %s", appEnv)
		}
		l.PostgresDSN(u + "_OWNER_DSN")
		l.PostgresDSN(u + "_APP_DSN")
		l.OTLPEndpoint("OTEL_EXPORTER_OTLP_ENDPOINT")
		if c := natsx.Load(l, "", "", ""); c.Password == "" {
			t.Errorf("%s: пароль NATS не принят", svc)
		}
		if svc == "identity" {
			l.Secret("IDENTITY_OTP_HMAC_KEY", 32)
			if seed := l.Secret("IDENTITY_TOKEN_SIGNING_KEY", 32); len(seed) != 32 {
				t.Errorf("IDENTITY_TOKEN_SIGNING_KEY: %d байт", len(seed))
			}
			l.Distinct("IDENTITY_OTP_HMAC_KEY", "IDENTITY_TOKEN_SIGNING_KEY")
			if pii.LoadKeyring(l, "IDENTITY_OTP_HMAC_KEY", "IDENTITY_TOKEN_SIGNING_KEY") == nil {
				t.Error("PII_KEKS не приняты")
			}
			if pii.LoadIndex(l, "IDENTITY_OTP_HMAC_KEY", "IDENTITY_TOKEN_SIGNING_KEY") == nil {
				t.Error("PII_INDEX_KEY не принят")
			}
		}
		if err := l.Err(); err != nil {
			t.Errorf("%s: APP_ENV=%s отверг stand.vars: %v", svc, appEnv, err)
		}
	}
}

// Ключи stand.vars каждого режима совпадают со своим образцом deploy/vps; в образце значений нет.
func TestVarsMatchExample(t *testing.T) {
	for mode, name := range map[string]string{"stand": "stand.vars.example", "prod": "stand.vars.prod.example"} {
		t.Run(mode, func(t *testing.T) {
			_, vars := genVars(t, mode)
			example, _ := readVars(t, filepath.Join(root, "deploy", "vps", name))
			for k, v := range example {
				if v != "" {
					t.Errorf("%s: у %s есть значение", name, k)
				}
				if _, ok := vars[k]; !ok {
					t.Errorf("%s: лишний ключ %s", name, k)
				}
			}
			for k := range vars {
				if _, ok := example[k]; !ok {
					t.Errorf("%s: нет ключа %s", name, k)
				}
			}
		})
	}
}

// Два запуска — разные секреты.
func TestVarsRandom(t *testing.T) {
	for mode, own := range map[string][]string{"stand": {"STAND_OPERATOR_TOTP_SECRET"}, "prod": nil} {
		_, a := genVars(t, mode)
		_, b := genVars(t, mode)
		for _, k := range append(own, "POSTGRES_PASSWORD", "IDENTITY_NATS_PASSWORD", "IDENTITY_TOKEN_SIGNING_KEY", "WEB_CRON_SECRET", "IDENTITY_PII_KEKS", "IDENTITY_TOKEN_KID") {
			if a[k] == "" || a[k] == b[k] {
				t.Errorf("%s, %s: пустое или одинаковое значение в двух запусках", mode, k)
			}
		}
	}
}

// Права: каталог стенда 0700 — и тогда, когда он уже был (install создаёт его через docker run -v
// с 0755); stand.vars 0600; postgres/init 0755, 01-web.sql и ключ Postgres 0644 — их читают
// процессы контейнеров не от root, конфиденциальность держит закрытый каталог стенда.
func TestFileModes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("права POSIX на Windows не применяются")
	}
	dir := filepath.Join(t.TempDir(), "senim")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	// Как после install: docker run -v создаёт каталог с 0755.
	if err := os.Chmod(dir, 0o755); err != nil { //nolint:gosec // G302: воспроизводим открытый каталог
		t.Fatal(err)
	}
	if err := run([]string{"vars", "-domain", "stand.example.kz", "-out", dir}); err != nil {
		t.Fatal(err)
	}
	certs := filepath.Join(dir, "certs")
	if err := os.Mkdir(certs, 0o700); err != nil {
		t.Fatal(err)
	}
	caCert, caKey, err := tlsx.NewCA("senim-stand-ca", 1825*24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(certs, "ca.pem"), caCert)
	writeFile(t, filepath.Join(certs, "ca-key.pem"), caKey)
	if err := run([]string{"postgres-cert", "-certs", certs}); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]os.FileMode{
		dir:                                      0o700,
		filepath.Join(dir, varsFile):             0o600,
		filepath.Join(dir, "postgres", "init"):   0o755,
		filepath.Join(dir, webSQLPath):           0o644,
		filepath.Join(certs, "postgres.pem"):     0o644,
		filepath.Join(certs, "postgres-key.pem"): 0o644,
	} {
		st, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := st.Mode().Perm(); got != want {
			t.Errorf("%s: права %o, нужно %o", path, got, want)
		}
	}
}

// listFiles — все файлы и каталоги под dir с содержимым файлов.
func listFiles(t *testing.T, dir string) map[string]string {
	t.Helper()
	fsys := os.DirFS(dir)
	res := map[string]string{}
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			res[p+"/"] = ""
			return nil
		}
		data, err := fs.ReadFile(fsys, p)
		res[p] = string(data)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

// Повторный vars при существующем stand.vars — ошибка; ни один файл не изменён и не создан.
func TestRefusesExistingVars(t *testing.T) {
	cases := map[string]func(t *testing.T, dir string){
		"после vars": func(t *testing.T, dir string) {
			if err := run([]string{"vars", "-domain", "stand.example.kz", "-out", dir}); err != nil {
				t.Fatal(err)
			}
		},
		"только stand.vars": func(t *testing.T, dir string) {
			if err := os.WriteFile(filepath.Join(dir, varsFile), []byte("# старый\nX=1\n"), 0o600); err != nil {
				t.Fatal(err)
			}
		},
		"только 01-web.sql": func(t *testing.T, dir string) {
			p := filepath.Join(dir, webSQLPath)
			if err := os.MkdirAll(filepath.Dir(p), 0o750); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("-- старый\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		},
	}
	for name, prepare := range cases {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			prepare(t, dir)
			before := listFiles(t, dir)
			for _, mode := range modes {
				// В stand.vars — ключи к данным: удалить каталог отказ не советует.
				if err := run(varsArgs(mode, "other.example.kz", dir)); err == nil || strings.Contains(err.Error(), "удалите") || !strings.Contains(err.Error(), "переименуйте каталог") {
					t.Fatalf("%s: ожидался отказ с советом переименовать каталог, получено: %v", mode, err)
				}
			}
			after := listFiles(t, dir)
			if len(before) != len(after) {
				t.Fatalf("набор файлов изменился: было %d, стало %d", len(before), len(after))
			}
			for p, data := range before {
				if after[p] != data {
					t.Errorf("%s изменён", p)
				}
			}
		})
	}
}

// 01-web.sql создаёт роль web с паролем WEB_DB_PASSWORD (как dev-проверка в tools/dbinit).
func TestWebInitPasswordMatches(t *testing.T) {
	dir, vars := genVars(t, "prod")
	pw := vars["WEB_DB_PASSWORD"]
	if pw == "" {
		t.Fatal("нет WEB_DB_PASSWORD")
	}
	sql, err := os.ReadFile(filepath.Join(dir, webSQLPath))
	if err != nil {
		t.Fatal(err)
	}
	s := string(sql)
	for _, want := range []string{
		`\set ON_ERROR_STOP on`,
		"CREATE ROLE web LOGIN PASSWORD '" + pw + "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
		"CREATE DATABASE web OWNER web;",
		`\connect web`,
		"ALTER SCHEMA public OWNER TO web;",
	} {
		if !strings.Contains(s, want) {
			t.Errorf("01-web.sql: нет %q", want)
		}
	}
	if strings.Contains(s, "dev-web") {
		t.Error("01-web.sql: dev-пароль")
	}
}

// Сертификат Postgres выпускается от CA стенда, проверяется цепочкой ca.pem для имени postgres,
// срок — по -days (по умолчанию 1825).
func TestPostgresCertSAN(t *testing.T) {
	for name, tc := range map[string]struct {
		args []string
		days int
	}{
		"-days 30":     {[]string{"-days", "30"}, 30},
		"по умолчанию": {nil, 1825},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			caCert, caKey, err := tlsx.NewCA("senim-stand-ca", 1825*24*time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			writeFile(t, filepath.Join(dir, "ca.pem"), caCert)
			writeFile(t, filepath.Join(dir, "ca-key.pem"), caKey)
			if err := run(append([]string{"postgres-cert", "-certs", dir}, tc.args...)); err != nil {
				t.Fatal(err)
			}
			leaf := parsePEMCert(t, filepath.Join(dir, "postgres.pem"))
			ca := parsePEMCert(t, filepath.Join(dir, "ca.pem"))
			roots := x509.NewCertPool()
			roots.AddCert(ca)
			if _, err := leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: "postgres", KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}); err != nil {
				t.Fatalf("цепочка для postgres: %v", err)
			}
			if !slices.Equal(leaf.DNSNames, []string{"postgres"}) {
				t.Errorf("SAN = %v", leaf.DNSNames)
			}
			want := time.Now().Add(time.Duration(tc.days) * 24 * time.Hour)
			if d := leaf.NotAfter.Sub(want); d > time.Minute || d < -time.Minute {
				t.Errorf("NotAfter %s, ожидался около %s", leaf.NotAfter, want)
			}
			keyPEM, err := os.ReadFile(filepath.Join(dir, "postgres-key.pem"))
			if err != nil {
				t.Fatal(err)
			}
			if b, _ := pem.Decode(keyPEM); b == nil || b.Type != "PRIVATE KEY" {
				t.Fatal("postgres-key.pem: нет ключа PEM")
			}
		})
	}
}

// Без CA — ошибка; существующий сертификат Postgres не перезаписывается; -days < 1 — ошибка.
func TestPostgresCertRefuses(t *testing.T) {
	dir := t.TempDir()
	if err := run([]string{"postgres-cert", "-certs", dir}); err == nil {
		t.Fatal("без ca.pem ожидалась ошибка")
	}
	caCert, caKey, err := tlsx.NewCA("senim-stand-ca", 1825*24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "ca.pem"), caCert)
	writeFile(t, filepath.Join(dir, "ca-key.pem"), caKey)
	if err := run([]string{"postgres-cert", "-certs", dir, "-days", "0"}); err == nil {
		t.Fatal("-days 0: ожидалась ошибка")
	}
	if err := run([]string{"postgres-cert", "-certs", dir}); err != nil {
		t.Fatal(err)
	}
	before := listFiles(t, dir)
	if err := run([]string{"postgres-cert", "-certs", dir}); err == nil {
		t.Fatal("повторный выпуск: ожидался отказ")
	}
	after := listFiles(t, dir)
	for p, data := range before {
		if after[p] != data {
			t.Errorf("%s изменён", p)
		}
	}
}

func TestDomainValidated(t *testing.T) {
	for _, d := range []string{
		"", " ", "https://stand.example.kz", "stand.example.kz/path", "stand.example.kz:443",
		"localhost", "Stand.Example.kz", "-stand.example.kz", "stand..example.kz", "stand.example.kz.",
		"stand example.kz", "127.0.0.1", "stand_x.example.kz",
	} {
		t.Run(d, func(t *testing.T) {
			dir := t.TempDir()
			if err := run([]string{"vars", "-domain", d, "-out", dir}); err == nil {
				t.Fatalf("домен %q: ожидалась ошибка", d)
			}
			if files := listFiles(t, dir); len(files) != 1 {
				t.Errorf("домен %q: созданы файлы %v", d, files)
			}
		})
	}
	for _, d := range []string{"stand.example.kz", "senim-stand.xn--80ao21a", "a.b.c.kz"} {
		if err := validateDomain(d); err != nil {
			t.Errorf("домен %q: %v", d, err)
		}
	}
}

func TestUnknownCommand(t *testing.T) {
	for _, args := range [][]string{nil, {"init"}, {"vars", "-out", t.TempDir()}} {
		if err := run(args); err == nil {
			t.Errorf("%v: ожидалась ошибка", args)
		}
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func writeFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func parsePEMCert(t *testing.T, path string) *x509.Certificate {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := pem.Decode(data)
	if b == nil {
		t.Fatalf("%s: нет PEM", path)
	}
	c, err := x509.ParseCertificate(b.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	return c
}
