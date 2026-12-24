package internal

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
)

func TestNewSender(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if s, err := newSender("mock", SMSCConfig{}, log); err != nil || s == nil {
		t.Fatalf("mock: %v %v", s, err)
	}
	cfg := SMSCConfig{APIKey: testSMSCKey, Sender: "ARNA"}
	s, err := newSender("smsc", cfg, log)
	if err != nil {
		t.Fatalf("smsc: %v", err)
	}
	if smsc, ok := s.(*smscSender); !ok || smsc.cfg != cfg {
		t.Fatalf("smsc: отправитель %T или его настройки не те", s)
	}
	if _, err := newSender("sms-gateway", cfg, log); err == nil {
		t.Fatal("неизвестный провайдер принят")
	}
}

// sms-check доходит до своего обработчика вместе с аргументами. Без ключа или без номера команда кончается до сети: код 1,
// ошибка называет, чего не хватает, а номера в выводе нет — и тогда, когда его набрали не туда.
func TestSMSCheckArguments(t *testing.T) {
	const digits = "7001234567"
	cases := map[string]struct {
		args []string
		want string
	}{
		"ключ не задан":      {[]string{"--phone", "+7" + digits}, "IDENTITY_SMSC_API_KEY"},
		"номер не задан":     {nil, "--phone"},
		"номер не РК":        {[]string{"--phone", "+1" + digits}, "--phone"},
		"лишний аргумент":    {[]string{"--phone", "+7" + digits, "+7" + digits}, "--phone"},
		"номер вместо флага": {[]string{"-+7" + digits}, "--phone"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			var out bytes.Buffer
			code := Main(context.Background(), append([]string{"sms-check"}, c.args...), func(string) (string, bool) { return "", false }, &out)
			if code != 1 {
				t.Errorf("код %d, want 1: %s", code, out.String())
			}
			if !strings.Contains(out.String(), c.want) {
				t.Errorf("в выводе нет %s: %s", c.want, out.String())
			}
			if strings.Contains(out.String(), digits) {
				t.Errorf("номер в выводе: %s", out.String())
			}
		})
	}
}

func TestNewEmailSender(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if s, err := newEmailSender("mock", log); err != nil || s == nil {
		t.Fatalf("mock: %v %v", s, err)
	}
	if _, err := newEmailSender("smtp", log); err == nil {
		t.Fatal("неизвестный провайдер принят")
	}
}
