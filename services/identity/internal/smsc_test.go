package internal

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"
)

const (
	smscTestKey    = "smsc-test-key-5f1c"
	smscTestPhone  = "+77001234567"
	smscTestCode   = "482913"
	smscAcceptBody = `{"id":1234,"cnt":1}`
)

// smscStub стоит вместо SMSC: считает запросы и соединения, хранит последний запрос.
type smscStub struct {
	*httptest.Server
	hits, conns atomic.Int32

	mu   sync.Mutex
	last *http.Request // форма уже разобрана
}

func (s *smscStub) request() *http.Request {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.last
}

func newSMSCStub(t *testing.T, answer http.HandlerFunc) *smscStub {
	t.Helper()
	s := &smscStub{}
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.hits.Add(1)
		if err := r.ParseForm(); err != nil {
			t.Errorf("форма: %v", err)
		}
		s.mu.Lock()
		s.last = r
		s.mu.Unlock()
		answer(w, r)
	}))
	srv.Config.ErrorLog = log.New(io.Discard, "", 0) // обрыв и отказ в рукопожатии здесь — часть тестов
	srv.Config.ConnState = func(_ net.Conn, st http.ConnState) {
		if st == http.StateNew {
			s.conns.Add(1)
		}
	}
	s.Server = srv
	return s
}

// smscServer — SMSC, который отвечает статусом status и телом body.
func smscServer(t *testing.T, status int, body string) *smscStub {
	t.Helper()
	return startSMSC(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	})
}

func startSMSC(t *testing.T, answer http.HandlerFunc) *smscStub {
	t.Helper()
	s := newSMSCStub(t, answer)
	s.Start()
	t.Cleanup(s.Close)
	return s
}

// rawAnswer отвечает байтами raw мимо net/http и рвёт соединение: так приходит испорченный ответ.
func rawAnswer(t *testing.T, raw string) http.HandlerFunc {
	t.Helper()
	return func(w http.ResponseWriter, _ *http.Request) {
		conn, _, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Errorf("hijack: %v", err)
			return
		}
		defer func() { _ = conn.Close() }()
		if _, err := io.WriteString(conn, raw); err != nil {
			t.Errorf("ответ: %v", err)
		}
	}
}

// closedAddr — адрес, на котором никто не слушает.
func closedAddr(t *testing.T) string {
	t.Helper()
	return "http://" + freeTCPAddr(t)
}

// wantNoSMSCSecrets: ни ключа, ни номера, ни кода — в любом виде, в том числе в закодированном теле запроса.
func wantNoSMSCSecrets(t *testing.T, where, text string) {
	t.Helper()
	for _, secret := range []string{smscTestKey, strings.TrimPrefix(smscTestPhone, "+"), smscTestCode} {
		if strings.Contains(text, secret) {
			t.Errorf("%s: видны ключ, номер или код (%q): %s", where, secret, text)
		}
	}
}

// smscTo — отправитель, который вместо SMSC ходит по адресам bases. Журнал без маскировки: тест видит то, что код
// передал логгеру, а не то, что логгер успел скрыть.
func smscTo(t *testing.T, cfg SMSCConfig, bases ...string) (*smscSender, *syncLog) {
	t.Helper()
	logs := &syncLog{}
	s := newSMSCSender(cfg, slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	s.bases = bases
	t.Cleanup(func() { wantNoSMSCSecrets(t, "журнал", logs.String()) })
	return s, logs
}

func sendSMSC(t *testing.T, s *smscSender) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), sendBudget)
	defer cancel()
	return sendSMSCWithin(ctx, t, s)
}

func sendSMSCWithin(ctx context.Context, t *testing.T, s *smscSender) error {
	t.Helper()
	err := s.Send(ctx, smscTestPhone, smscTestCode)
	if err != nil {
		wantNoSMSCSecrets(t, "ошибка", err.Error())
	}
	return err
}

func wantLevel(t *testing.T, logs *syncLog, level string) {
	t.Helper()
	if !strings.Contains(logs.String(), `"level":"`+level+`"`) {
		t.Errorf("в журнале нет записи %s: %s", level, logs.String())
	}
}

func wantNoLevel(t *testing.T, logs *syncLog, levels ...string) {
	t.Helper()
	for _, level := range levels {
		if strings.Contains(logs.String(), `"level":"`+level+`"`) {
			t.Errorf("в журнале лишняя запись %s: %s", level, logs.String())
		}
	}
}

// Ключ и номер — только в теле запроса: адрес попадает в журналы прокси и сервера.
func TestSMSCRequest(t *testing.T) {
	for sender, extra := range map[string]url.Values{"": {}, "ARNA": {"sender": {"ARNA"}}} {
		srv := smscServer(t, http.StatusOK, smscAcceptBody)
		s, _ := smscTo(t, SMSCConfig{APIKey: smscTestKey, Sender: sender}, srv.URL)
		if err := sendSMSC(t, s); err != nil {
			t.Fatal(err)
		}
		r := srv.request()
		if r.Method != http.MethodPost || r.URL.Path != "/sys/send.php" || r.URL.RawQuery != "" {
			t.Errorf("запрос %s %s?%s, want POST /sys/send.php без параметров", r.Method, r.URL.Path, r.URL.RawQuery)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/x-www-form-urlencoded" {
			t.Errorf("Content-Type = %q", ct)
		}
		want := url.Values{
			"apikey": {smscTestKey}, "phones": {smscTestPhone}, "mes": {smsText(smscTestCode)},
			"charset": {"utf-8"}, "fmt": {"3"}, "valid": {"00:05"},
		}
		for k, v := range extra {
			want[k] = v
		}
		if !reflect.DeepEqual(r.PostForm, want) {
			t.Errorf("имя отправителя %q: тело %v, want %v", sender, r.PostForm, want)
		}
	}
}

func TestSMSCAccepted(t *testing.T) {
	for _, body := range []string{smscAcceptBody, `{"id":"1234"}`, `{"error_code":0,"id":7}`} {
		s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, smscServer(t, http.StatusOK, body).URL)
		if err := sendSMSC(t, s); err != nil {
			t.Errorf("%s: %v", body, err)
		}
		wantNoLevel(t, logs, "WARN", "ERROR")
	}
}

// Код ошибки важнее id: у ошибок 3, 6, 7 и 8 SMSC отдаёт и его. Текст ошибки в журнал не идёт — в нём бывает номер.
func TestSMSCRefusalCodes(t *testing.T) {
	for n := 1; n <= 9; n++ {
		text := "error for " + smscTestPhone
		bodies := []string{
			fmt.Sprintf(`{"error":%q,"error_code":%d}`, text, n),
			fmt.Sprintf(`{"error":%q,"error_code":%d,"id":55}`, text, n),
			fmt.Sprintf(`{"id":"55","error":%q,"error_code":"%d"}`, text, n),
			// Описание в windows-1251 — не UTF-8, но код разбирается.
			fmt.Sprintf("{\"error\":\"\xee\xf8\xe8\xe1\xea\xe0\",\"error_code\":%d}", n),
		}
		for _, body := range bodies {
			spare := smscServer(t, http.StatusOK, smscAcceptBody)
			s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, smscServer(t, http.StatusOK, body).URL, spare.URL)
			err := sendSMSC(t, s)
			if n == 7 || n == 8 {
				if !errors.Is(err, errOTPUndeliverable) || errors.Is(err, errOTPNotSent) {
					t.Errorf("%s: %v, want errOTPUndeliverable", body, err)
				}
				wantNoLevel(t, logs, "ERROR")
			} else {
				if !errors.Is(err, errOTPNotSent) || errors.Is(err, errOTPUndeliverable) {
					t.Errorf("%s: %v, want errOTPNotSent", body, err)
				}
				wantLevel(t, logs, "ERROR")
			}
			if !strings.Contains(logs.String(), fmt.Sprintf(`"smsc_error":%d`, n)) {
				t.Errorf("%s: в журнале нет кода ошибки: %s", body, logs.String())
			}
			if spare.hits.Load() != 0 {
				t.Errorf("%s: после отказа запрос ушёл и на резервный адрес", body)
			}
		}
	}
	// Код, которого нет в описании API, — тоже отказ: SMSC ответил ошибкой.
	s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, smscServer(t, http.StatusOK, `{"error":"x","error_code":77}`).URL)
	if err := sendSMSC(t, s); !errors.Is(err, errOTPNotSent) {
		t.Errorf("неизвестный код: %v", err)
	}
	wantLevel(t, logs, "ERROR")
}

// Ответ не 200 — отказ. Перенаправлению не следуем: ключ и номер ушли бы на чужой адрес.
func TestSMSCStatusRefused(t *testing.T) {
	elsewhere := smscServer(t, http.StatusOK, smscAcceptBody)
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect, http.StatusForbidden, http.StatusInternalServerError} {
		srv := startSMSC(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Location", elsewhere.URL+"/sys/send.php")
			w.WriteHeader(status)
			_, _ = io.WriteString(w, smscAcceptBody)
		})
		s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, srv.URL, elsewhere.URL)
		if err := sendSMSC(t, s); !errors.Is(err, errOTPNotSent) {
			t.Errorf("HTTP %d: %v, want errOTPNotSent", status, err)
		}
		wantLevel(t, logs, "ERROR")
		if !strings.Contains(logs.String(), fmt.Sprintf(`"http_status":%d`, status)) {
			t.Errorf("HTTP %d: статуса нет в журнале: %s", status, logs.String())
		}
	}
	// Location, который не разобрать, — тот же отказ, а не «исход неизвестен».
	s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey},
		startSMSC(t, rawAnswer(t, "HTTP/1.1 302 Found\r\nLocation: http://a b/%zz\r\nContent-Length: 0\r\n\r\n")).URL, elsewhere.URL)
	if err := sendSMSC(t, s); !errors.Is(err, errOTPNotSent) {
		t.Errorf("302 с испорченным Location: %v, want errOTPNotSent", err)
	}
	if !strings.Contains(logs.String(), `"http_status":302`) {
		t.Errorf("302 с испорченным Location: статуса нет в журнале: %s", logs.String())
	}
	if n := elsewhere.hits.Load(); n != 0 {
		t.Errorf("запросов на другой адрес: %d, want 0", n)
	}
}

// Запрос ушёл, ответа нет или он непонятен: SMS могла дойти. Код остаётся действующим, на резервный адрес запрос не идёт —
// человек получил бы две SMS.
func TestSMSCUnclearKeepsCode(t *testing.T) {
	silent := func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }
	cases := map[string]http.HandlerFunc{
		"HTML": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, "<html>"+smscTestPhone+"</html>")
		},
		"пустое тело":    func(http.ResponseWriter, *http.Request) {},
		"пустой объект":  func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{}`) },
		"id — null":      func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{"id":null}`) },
		"код — не число": func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{"error_code":"?","id":1}`) },
		"больше 64 КБ": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"x":"`+strings.Repeat("a", 64<<10)+`","id":1}`)
		},
		"обрыв после запроса": func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) },
		"обрыв в теле": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Length", "100")
			_, _ = io.WriteString(w, `{"id":1`)
		},
		"молчит": silent,
		// Ошибка net/http цитирует испорченный ответ, а в нём бывает номер: журнал проверяет smscTo.
		"номер в строке статуса": rawAnswer(t, "HTTP/1.1 "+smscTestPhone+"\r\n\r\n"),
		"номер в заголовке":      rawAnswer(t, "HTTP/1.1 200 OK\r\nbad header "+smscTestPhone+"\r\n\r\n"),
		"номер в длине тела":     rawAnswer(t, "HTTP/1.1 200 OK\r\nContent-Length: "+smscTestPhone+"z\r\n\r\n"),
		"номер в кодировке тела": rawAnswer(t, "HTTP/1.1 200 OK\r\nTransfer-Encoding: "+smscTestPhone+"\r\n\r\n"),
		"номер в хвосте тела":    rawAnswer(t, "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\nbad trailer "+smscTestPhone+"\r\n\r\n"),
	}
	reasons := map[string]error{"обрыв после запроса": errSMSCBroken, "обрыв в теле": errSMSCBroken, "молчит": errSMSCSilent}
	for name, answer := range cases {
		t.Run(name, func(t *testing.T) {
			spare := smscServer(t, http.StatusOK, smscAcceptBody)
			first := startSMSC(t, answer)
			s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, first.URL, spare.URL)
			ctx, cancel := context.WithTimeout(context.Background(), 700*time.Millisecond)
			defer cancel()
			if err := sendSMSCWithin(ctx, t, s); err != nil {
				t.Errorf("Send: %v, want nil", err)
			}
			wantLevel(t, logs, "WARN")
			wantNoLevel(t, logs, "ERROR")
			want := reasons[name]
			if want == nil {
				want = errSMSCUnparsed
			}
			if !strings.Contains(logs.String(), `"reason":"`+want.Error()+`"`) {
				t.Errorf("в журнале нет причины %q: %s", want, logs.String())
			}
			if first.hits.Load() != 1 || spare.hits.Load() != 0 {
				t.Errorf("запросов: %d основному, %d резервному, want 1 и 0", first.hits.Load(), spare.hits.Load())
			}
		})
	}
}

// silentTLS принимает TCP и молчит: рукопожатия TLS не будет.
func silentTLS(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var conns []net.Conn
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			conns = append(conns, c)
		}
	}()
	t.Cleanup(func() {
		_ = l.Close()
		<-done
		for _, c := range conns {
			_ = c.Close()
		}
	})
	return "https://" + l.Addr().String()
}

// Соединения с основным адресом не было — запрос точно не ушёл, и резервный пробуется в том же сроке.
func TestSMSCFallsBackWhenNotConnected(t *testing.T) {
	untrusted := newSMSCStub(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, smscAcceptBody) })
	untrusted.StartTLS()
	t.Cleanup(untrusted.Close)
	for name, first := range map[string]string{
		"порт закрыт":           closedAddr(t),
		"TCP есть, TLS молчит":  silentTLS(t),
		"сертификат не от SMSC": untrusted.URL,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			spare := smscServer(t, http.StatusOK, smscAcceptBody)
			s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, first, spare.URL)
			start := time.Now()
			if err := sendSMSC(t, s); err != nil {
				t.Fatalf("Send: %v", err)
			}
			if spare.hits.Load() != 1 {
				t.Errorf("запросов резервному адресу: %d, want 1", spare.hits.Load())
			}
			// Соединение с основным адресом (TCP и TLS вместе) — не дольше smscConnect: остальное время — резервному.
			if took := time.Since(start); took > smscConnect+2*time.Second {
				t.Errorf("отправка заняла %s: срок соединения %s не выдержан", took, smscConnect)
			}
			wantLevel(t, logs, "WARN")
			wantNoLevel(t, logs, "ERROR")
		})
	}
	t.Cleanup(func() {
		if untrusted.hits.Load() != 0 {
			t.Error("запрос с ключом ушёл серверу с чужим сертификатом")
		}
	})
}

func TestSMSCNoConnectionAnywhere(t *testing.T) {
	s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, closedAddr(t), closedAddr(t))
	if err := sendSMSC(t, s); !errors.Is(err, errOTPNotSent) {
		t.Fatalf("Send: %v, want errOTPNotSent", err)
	}
	wantLevel(t, logs, "ERROR")
}

// В бою адрес — https: соединение набирает свой DialTLSContext, а «соединение есть» наступает после рукопожатия.
func TestSMSCOverTLS(t *testing.T) {
	srv := newSMSCStub(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, smscAcceptBody) })
	srv.StartTLS()
	t.Cleanup(srv.Close)
	roots := x509.NewCertPool()
	roots.AddCert(srv.Certificate())
	s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, srv.URL)
	s.transport = smscTransport(&tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12})
	if err := sendSMSC(t, s); err != nil {
		t.Fatal(err)
	}
	wantNoLevel(t, logs, "WARN", "ERROR")
	if srv.request().PostForm.Get("apikey") != smscTestKey {
		t.Error("ключ не дошёл")
	}
}

func TestSMSCProductionAddresses(t *testing.T) {
	s := newSMSCSender(SMSCConfig{APIKey: smscTestKey}, slog.New(slog.DiscardHandler))
	if want := []string{"https://smsc.kz", "https://www2.smsc.kz"}; !reflect.DeepEqual(s.bases, want) {
		t.Fatalf("адреса %v, want %v", s.bases, want)
	}
}

// Соединение на каждый запрос своё: разорванное старое выглядело бы как «запрос ушёл, ответа нет».
func TestSMSCNewConnectionPerRequest(t *testing.T) {
	srv := smscServer(t, http.StatusOK, smscAcceptBody)
	s, _ := smscTo(t, SMSCConfig{APIKey: smscTestKey}, srv.URL)
	for range 3 {
		if err := sendSMSC(t, s); err != nil {
			t.Fatal(err)
		}
	}
	if srv.conns.Load() != 3 {
		t.Fatalf("соединений %d, want 3", srv.conns.Load())
	}
}

// SMSC отказывает при пятнадцати запросах сразу: шестой ждёт, пока освободится место.
func TestSMSCParallelLimit(t *testing.T) {
	arrived, release := make(chan struct{}, smscParallel+1), make(chan struct{})
	srv := startSMSC(t, func(w http.ResponseWriter, _ *http.Request) {
		arrived <- struct{}{}
		<-release
		_, _ = io.WriteString(w, smscAcceptBody)
	})
	s, _ := smscTo(t, SMSCConfig{APIKey: smscTestKey}, srv.URL)
	results := make(chan error, smscParallel+1)
	for range smscParallel + 1 {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), sendBudget)
			defer cancel()
			results <- s.Send(ctx, smscTestPhone, smscTestCode)
		}()
	}
	for range smscParallel {
		<-arrived
	}
	select {
	case <-arrived:
		t.Error("шестой запрос ушёл, пока идут пять")
	case <-time.After(200 * time.Millisecond):
	}
	close(release)
	for range smscParallel + 1 {
		if err := <-results; err != nil {
			t.Errorf("Send: %v", err)
		}
	}
	if srv.hits.Load() != smscParallel+1 {
		t.Errorf("запросов %d, want %d", srv.hits.Load(), smscParallel+1)
	}
}

// Не дождался очереди за свой срок — SMS точно не отправлена; место в очереди при этом не теряется.
func TestSMSCQueueTimeout(t *testing.T) {
	srv := smscServer(t, http.StatusOK, smscAcceptBody)
	s, logs := smscTo(t, SMSCConfig{APIKey: smscTestKey}, srv.URL)
	for range smscParallel {
		s.slots <- struct{}{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := sendSMSCWithin(ctx, t, s); !errors.Is(err, errOTPNotSent) {
		t.Fatalf("Send: %v, want errOTPNotSent", err)
	}
	wantLevel(t, logs, "ERROR")
	if srv.hits.Load() != 0 {
		t.Fatal("запрос ушёл мимо очереди")
	}
	for range smscParallel {
		<-s.slots
	}
	for range smscParallel + 1 {
		if err := sendSMSC(t, s); err != nil {
			t.Fatalf("очередь не освободилась: %v", err)
		}
	}
}

// Название в SMS — из brand.ts: текст живёт здесь, потому что код знает только identity. Одна SMS — до 70 знаков кириллицы.
func TestSMSTextBrand(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "apps", "web", "src", "config", "brand.ts"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?m)^\s*name: "([^"]+)",$`).FindSubmatch(src)
	if m == nil {
		t.Fatal("в brand.ts не найдено name")
	}
	if got, want := smsText("123456"), string(m[1])+": код для входа 123456. Никому его не сообщайте."; got != want {
		t.Errorf("текст %q, want %q", got, want)
	}
	if n := utf8.RuneCountInString(smsText("123456")); n > 70 {
		t.Errorf("в тексте %d знаков — это уже две SMS", n)
	}
}
