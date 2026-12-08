package main

import (
	"crypto/x509"
	"encoding/pem"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// devOptions — опции запуска без флагов (как в npm run v2:certs).
func devOptions(t *testing.T, dir string) options {
	t.Helper()
	o, err := parseArgs([]string{"-out", dir})
	if err != nil {
		t.Fatal(err)
	}
	return o
}

func caPaths(dir string) (cert, key string) {
	return filepath.Join(dir, "ca"+certExt), filepath.Join(dir, "ca"+keySuffix)
}

func TestLoadOrCreateCACreatesAndReuses(t *testing.T) {
	dir := t.TempDir()
	c1, k1, err := loadOrCreateCA(dir, defaultCAName, defaultValidFor)
	if err != nil {
		t.Fatal(err)
	}
	c2, k2, err := loadOrCreateCA(dir, defaultCAName, defaultValidFor)
	if err != nil {
		t.Fatal(err)
	}
	if string(c1) != string(c2) || string(k1) != string(k2) {
		t.Fatal("existing CA was replaced")
	}
}

func TestLoadOrCreateCAHalfStates(t *testing.T) {
	cases := map[string]string{"cert only": "cert", "key only": "key"}
	for name, keep := range cases {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if _, _, err := loadOrCreateCA(dir, defaultCAName, defaultValidFor); err != nil {
				t.Fatal(err)
			}
			certPath, keyPath := caPaths(dir)
			remove, kept := keyPath, certPath
			if keep == "key" {
				remove, kept = certPath, keyPath
			}
			if err := os.Remove(remove); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(kept)
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err := loadOrCreateCA(dir, defaultCAName, defaultValidFor); err == nil {
				t.Fatal("incomplete CA must be an error")
			}
			after, err := os.ReadFile(kept)
			if err != nil || string(before) != string(after) {
				t.Fatal("remaining CA file was modified")
			}
			if _, err := os.Stat(remove); !os.IsNotExist(err) {
				t.Fatal("missing CA file must not be recreated")
			}
		})
	}
}

// Ключи листовых сертификатов монтируются в контейнеры с другими uid (65532 distroless, 101 Envoy,
// 1000 node) — они должны быть читаемы всем. Ключ CA в контейнеры не попадает и остаётся 0600.
func TestKeyModes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("права POSIX на Windows не применяются")
	}
	dir := t.TempDir()
	if err := run(devOptions(t, dir)); err != nil {
		t.Fatal(err)
	}
	want := map[string]os.FileMode{"ca" + keySuffix: 0o600}
	for _, name := range names {
		want[name+keySuffix] = 0o644
		want[name+certExt] = 0o644
	}
	for file, mode := range want {
		st, err := os.Stat(filepath.Join(dir, file))
		if err != nil {
			t.Fatal(err)
		}
		if got := st.Mode().Perm(); got != mode {
			t.Errorf("%s: права %o, want %o", file, got, mode)
		}
	}
}

// edge внутреннему CA не нужен (ADR-011): devcerts ему сертификат не выпускает.
func TestNoCertForEdge(t *testing.T) {
	dir := t.TempDir()
	if err := run(devOptions(t, dir)); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"edge" + certExt, "edge" + keySuffix} {
		if _, err := os.Stat(filepath.Join(dir, f)); !os.IsNotExist(err) {
			t.Errorf("%s: devcerts не должен выпускать сертификат edge (err=%v)", f, err)
		}
	}
	for _, name := range []string{"mesh", "web", "identity"} {
		if _, err := os.Stat(filepath.Join(dir, name+certExt)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func readCert(t *testing.T, path string) *x509.Certificate {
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

// expiresIn проверяет срок сертификата: NotAfter ≈ сейчас + validFor (допуск — минута).
func expiresIn(t *testing.T, name string, c *x509.Certificate, validFor time.Duration) {
	t.Helper()
	want := time.Now().Add(validFor)
	if d := c.NotAfter.Sub(want); d > time.Minute || d < -time.Minute {
		t.Errorf("%s: NotAfter %s, ожидался около %s", name, c.NotAfter, want)
	}
}

// Без флагов — как раньше: CA senim-dev-ca, срок 365 дней.
func TestParseArgsDefaults(t *testing.T) {
	o := devOptions(t, "x")
	if o.out != "x" || o.caName != "senim-dev-ca" || o.caNameSet || o.validFor != 365*24*time.Hour {
		t.Fatalf("умолчания: %+v", o)
	}
}

func TestParseArgsFlags(t *testing.T) {
	o, err := parseArgs([]string{"-out", "c", "-ca-name", "senim-stand-ca", "-days", "1825"})
	if err != nil {
		t.Fatal(err)
	}
	if o.out != "c" || o.caName != "senim-stand-ca" || !o.caNameSet || o.validFor != 1825*24*time.Hour {
		t.Fatalf("флаги не применены: %+v", o)
	}
}

func TestParseArgsRejects(t *testing.T) {
	for name, args := range map[string][]string{
		"без -out":      {},
		"-days 0":       {"-out", "c", "-days", "0"},
		"-days < 0":     {"-out", "c", "-days", "-1"},
		"пустое имя CA": {"-out", "c", "-ca-name", " "},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := parseArgs(args); err == nil {
				t.Fatal("ожидалась ошибка")
			}
		})
	}
}

// -ca-name и -days доходят до CA и листовых сертификатов; лист проверяется цепочкой нового CA.
func TestRunAppliesCANameAndDays(t *testing.T) {
	dir := t.TempDir()
	validFor := 1825 * 24 * time.Hour
	if err := run(options{out: dir, caName: "senim-stand-ca", validFor: validFor}); err != nil {
		t.Fatal(err)
	}
	ca := readCert(t, filepath.Join(dir, "ca"+certExt))
	if ca.Subject.CommonName != "senim-stand-ca" {
		t.Errorf("CN CA = %q", ca.Subject.CommonName)
	}
	expiresIn(t, "ca", ca, validFor)
	roots := x509.NewCertPool()
	roots.AddCert(ca)
	for _, name := range names {
		leaf := readCert(t, filepath.Join(dir, name+certExt))
		expiresIn(t, name, leaf, validFor)
		if _, err := leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: name, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageAny}}); err != nil {
			t.Errorf("%s: цепочка: %v", name, err)
		}
	}
}

// Без флагов dev-поведение прежнее: senim-dev-ca и 365 дней.
func TestRunDefaultsAsBefore(t *testing.T) {
	dir := t.TempDir()
	if err := run(devOptions(t, dir)); err != nil {
		t.Fatal(err)
	}
	ca := readCert(t, filepath.Join(dir, "ca"+certExt))
	if ca.Subject.CommonName != "senim-dev-ca" {
		t.Errorf("CN CA = %q", ca.Subject.CommonName)
	}
	expiresIn(t, "ca", ca, 365*24*time.Hour)
	expiresIn(t, "web", readCert(t, filepath.Join(dir, "web"+certExt)), 365*24*time.Hour)
}

// Явный -ca-name, не совпадающий с CN существующего CA, — предупреждение (CA переиспользуется);
// совпадение или флаг по умолчанию — без предупреждения.
func TestCANameWarning(t *testing.T) {
	dir := t.TempDir()
	if err := run(devOptions(t, dir)); err != nil {
		t.Fatal(err)
	}
	caPath, _ := caPaths(dir)
	ca, err := os.ReadFile(caPath)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name     string
		o        options
		wantWarn bool
	}{
		{"явный, другой", options{caName: "senim-stand-ca", caNameSet: true}, true},
		{"явный, тот же", options{caName: "senim-dev-ca", caNameSet: true}, false},
		{"по умолчанию", options{caName: "senim-stand-ca"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			warn, err := caNameWarning(ca, tc.o)
			if err != nil {
				t.Fatal(err)
			}
			if (warn != "") != tc.wantWarn {
				t.Fatalf("предупреждение %q, ожидалось: %v", warn, tc.wantWarn)
			}
			if tc.wantWarn && !strings.Contains(warn, "senim-dev-ca") {
				t.Errorf("предупреждение не называет имя существующего CA: %q", warn)
			}
		})
	}
	// run на каталоге с dev-CA и явным другим именем не падает и CA не меняет.
	o := devOptions(t, dir)
	o.caName, o.caNameSet = "senim-stand-ca", true
	if err := run(o); err != nil {
		t.Fatal(err)
	}
	if after, _ := os.ReadFile(caPath); string(after) != string(ca) {
		t.Fatal("существующий CA заменён")
	}
}
