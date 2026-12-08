// Команда cronping — задание контейнера cron стенда на VPS (спека
// docs/superpowers/specs/2026-12-07-vps-stand-paylink-design.md, 5.5):
//
//	cronping [-secret-file /run/senim-cron.secret] [-timeout 60s] <адрес>
//
// GET адреса с заголовком Authorization: Bearer <секрет из файла>. Секрет читается из файла (0600, его пишет
// tools-entrypoint.sh cron) и не попадает ни в аргументы процесса (их видно в ps хоста), ни в вывод. Печатает
// время и код ответа; код выхода 0 — только при ответе 2xx.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	defaultSecretFile = "/run/senim-cron.secret" //nolint:gosec // G101: путь к файлу секрета, не сам секрет
	defaultTimeout    = 60 * time.Second
	timeLayout        = "2006-01-02 15:04:05 -0700"
	// Тело ответа не нужно; читается не больше этого, чтобы соединение вернулось в пул.
	maxDrain = 64 << 10
)

var errUsage = errors.New("usage: cronping [-secret-file /run/senim-cron.secret] [-timeout 60s] <адрес>")

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, time.Now))
}

// run возвращает код выхода: 0 — ответ 2xx, 1 — другой код или нет ответа, 2 — неверный вызов.
func run(args []string, stdout, stderr io.Writer, now func() time.Time) int {
	set := flag.NewFlagSet("cronping", flag.ContinueOnError)
	set.SetOutput(stderr)
	secretFile := set.String("secret-file", defaultSecretFile, "файл с секретом cron (WEB_CRON_SECRET)")
	timeout := set.Duration("timeout", defaultTimeout, "таймаут запроса")
	if err := set.Parse(args); err != nil {
		_, _ = fmt.Fprintln(stderr, errUsage)
		return 2
	}
	if set.NArg() != 1 || *timeout <= 0 {
		_, _ = fmt.Fprintln(stderr, errUsage)
		return 2
	}
	target := set.Arg(0)
	if u, err := url.Parse(target); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		_, _ = fmt.Fprintf(stderr, "cronping: адрес: нужен http(s)://хост/путь, получено %q\n", target)
		return 2
	}
	secret, err := readSecret(*secretFile)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "cronping:", err)
		return 1
	}

	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	code, err := get(ctx, target, secret)
	stamp := now().Format(timeLayout)
	if err != nil {
		// Ошибка net/http содержит метод и адрес, но не заголовки.
		_, _ = fmt.Fprintf(stdout, "%s cron: GET %s — нет ответа: %v\n", stamp, target, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "%s cron: GET %s — %d\n", stamp, target, code)
	if code < 200 || code > 299 {
		return 1
	}
	return 0
}

func readSecret(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("секрет: %w (его пишет tools-entrypoint.sh cron)", err)
	}
	secret := strings.TrimSpace(string(b))
	if secret == "" || strings.ContainsAny(secret, "\r\n") {
		return "", fmt.Errorf("секрет: в %s нужна одна непустая строка", path)
	}
	return secret, nil
}

// get делает GET без перехода по редиректам: заголовок с секретом уходит только на заданный адрес.
func get(ctx context.Context, target, secret string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+secret)
	client := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxDrain))
	return resp.StatusCode, nil
}
