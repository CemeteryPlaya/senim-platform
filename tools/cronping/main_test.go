package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const secret = "0123456789abcdef0123456789abcdef"

var fixed = func() time.Time { return time.Date(2026, 12, 8, 13, 50, 4, 0, time.FixedZone("ALMT", 5*3600)) }

func writeSecret(t *testing.T, value string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "senim-cron.secret")
	if err := os.WriteFile(path, []byte(value), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// server отвечает 200 только на верный заголовок, иначе 401; запоминает число запросов.
func server(t *testing.T) (*httptest.Server, *int) {
	t.Helper()
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Method != http.MethodGet || r.URL.Path != "/api/cron/run" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+secret {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	return srv, &hits
}

func call(args ...string) (int, string, string) {
	var stdout, stderr bytes.Buffer
	code := run(args, &stdout, &stderr, fixed)
	return code, stdout.String(), stderr.String()
}

func noSecret(t *testing.T, out ...string) {
	t.Helper()
	for _, s := range out {
		if strings.Contains(s, secret) {
			t.Fatalf("секрет в выводе: %q", s)
		}
	}
}

func TestRightSecretOK(t *testing.T) {
	srv, hits := server(t)
	code, stdout, stderr := call("-secret-file", writeSecret(t, secret+"\n"), srv.URL+"/api/cron/run")
	if code != 0 {
		t.Fatalf("код выхода %d, stdout %q, stderr %q", code, stdout, stderr)
	}
	want := "2026-12-08 13:50:04 +0500 cron: GET " + srv.URL + "/api/cron/run — 200\n"
	if stdout != want {
		t.Fatalf("stdout %q, нужно %q", stdout, want)
	}
	if *hits != 1 {
		t.Fatalf("запросов %d, нужен 1", *hits)
	}
	noSecret(t, stdout, stderr)
}

func TestWrongSecretFails(t *testing.T) {
	srv, _ := server(t)
	code, stdout, stderr := call("-secret-file", writeSecret(t, "deadbeef"), srv.URL+"/api/cron/run")
	if code == 0 {
		t.Fatalf("401 дал код выхода 0")
	}
	if !strings.HasSuffix(stdout, " — 401\n") {
		t.Fatalf("stdout %q: нужен код 401", stdout)
	}
	noSecret(t, stdout, stderr)
}

func TestRedirectNotFollowed(t *testing.T) {
	var leaked bool
	other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		leaked = r.Header.Get("Authorization") != ""
	}))
	t.Cleanup(other.Close)
	srv := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusFound))
	t.Cleanup(srv.Close)
	code, stdout, stderr := call("-secret-file", writeSecret(t, secret), srv.URL)
	if code == 0 || !strings.HasSuffix(stdout, " — 302\n") {
		t.Fatalf("редирект: код %d, stdout %q", code, stdout)
	}
	if leaked {
		t.Fatal("секрет ушёл по редиректу")
	}
	noSecret(t, stdout, stderr)
}

func TestNoAnswer(t *testing.T) {
	srv, _ := server(t)
	addr := srv.URL
	srv.Close()
	code, stdout, stderr := call("-secret-file", writeSecret(t, secret), "-timeout", "2s", addr+"/api/cron/run")
	if code != 1 || !strings.Contains(stdout, "нет ответа") {
		t.Fatalf("нет сервера: код %d, stdout %q", code, stdout)
	}
	noSecret(t, stdout, stderr)
}

func TestBadSecretFile(t *testing.T) {
	srv, hits := server(t)
	for name, path := range map[string]string{
		"нет файла":  filepath.Join(t.TempDir(), "missing"),
		"пустой":     writeSecret(t, " \n"),
		"две строки": writeSecret(t, secret+"\n"+secret),
	} {
		code, stdout, stderr := call("-secret-file", path, srv.URL+"/api/cron/run")
		if code != 1 || stdout != "" || !strings.HasPrefix(stderr, "cronping: секрет:") {
			t.Fatalf("%s: код %d, stdout %q, stderr %q", name, code, stdout, stderr)
		}
		noSecret(t, stdout, stderr)
	}
	if *hits != 0 {
		t.Fatalf("без секрета ушло %d запросов", *hits)
	}
}

func TestUsage(t *testing.T) {
	for _, args := range [][]string{
		{},
		{"http://a/1", "http://a/2"},
		{"web:3000/api/cron/run"},
		{"ftp://web/x"},
		{"-timeout", "0s", "http://web/x"},
		{"-unknown", "http://web/x"},
	} {
		if code, _, _ := call(args...); code != 2 {
			t.Fatalf("%q: код %d, нужен 2", args, code)
		}
	}
}
