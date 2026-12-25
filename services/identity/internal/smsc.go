package internal

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync/atomic"
	"time"
)

const (
	// smscParallel — запросов к SMSC сразу на процесс: на пятнадцать одновременных SMSC отвечает ошибкой 9, а тем же
	// ключом пользуются другие реплики и web.
	smscParallel = 5
	// smscConnect — срок соединения с одним адресом (DNS, TCP и TLS вместе): остальное время отправки — резервному.
	smscConnect = 1500 * time.Millisecond
	// smscMaxReply — сколько читать из ответа.
	smscMaxReply = 64 << 10

	smscSendPath    = "/sys/send.php"
	smscBalancePath = "/sys/balance.php"
)

// Коды ошибок SMSC, по которым номер не принимает SMS: неверный формат и «не может быть доставлено».
const (
	smscBadPhone      = 7
	smscUndeliverable = 8
)

// SMSCConfig — доступ к SMSC.kz. Логгер ключ не скрывает: ни эту структуру, ни тело запроса в журнал и в ошибки не
// передавать.
type SMSCConfig struct {
	APIKey string
	// Sender — имя отправителя; пусто — имя по умолчанию из кабинета SMSC.
	Sender string
}

// smscSender отправляет код через SMSC.kz (https://smsc.kz/api/http/).
type smscSender struct {
	cfg SMSCConfig
	log *slog.Logger
	// transport вызывается без http.Client: тот следует перенаправлениям (ключ и номер ушли бы на чужой адрес), а ответ с
	// испорченным Location превращает в ошибку — отказ выглядел бы неизвестным исходом.
	transport *http.Transport
	bases     []string // основной и резервный адрес
	slots     chan struct{}
}

func newSMSCSender(cfg SMSCConfig, log *slog.Logger) *smscSender {
	return &smscSender{
		cfg: cfg, log: log,
		transport: smscTransport(nil),
		bases:     []string{"https://smsc.kz", "https://www2.smsc.kz"},
		slots:     make(chan struct{}, smscParallel),
	}
}

// smscTransport — соединение на каждый запрос своё: по разорванному старому запрос выглядел бы ушедшим без ответа.
// Прокси из окружения не используется. tlsConfig — nil, кроме тестов.
func smscTransport(tlsConfig *tls.Config) *http.Transport {
	return &http.Transport{
		DisableKeepAlives: true,
		DialContext:       withinSMSCConnect(&net.Dialer{}),
		DialTLSContext:    withinSMSCConnect(&tls.Dialer{Config: tlsConfig}),
	}
}

type contextDialer interface {
	DialContext(ctx context.Context, network, addr string) (net.Conn, error)
}

// withinSMSCConnect ограничивает соединение сроком smscConnect. Срок ставится здесь: Transport не передаёт в набор срок
// запроса, а Dialer.Timeout вместе с TLSHandshakeTimeout дали бы его дважды.
func withinSMSCConnect(d contextDialer) func(ctx context.Context, network, addr string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		ctx, cancel := context.WithTimeout(ctx, smscConnect)
		defer cancel()
		return d.DialContext(ctx, network, addr)
	}
}

// smsText — текст SMS с кодом. Он здесь, а не в web: код знает только identity (ADR-020). Название продукта сверяет с
// brand.ts тест; имя отправителя сначала общее, поэтому название — в самом тексте.
func smsText(code string) string {
	return "ARNA: код для входа " + code + ". Никому его не сообщайте."
}

// message — параметры send.php. Они общие для отправки и для sms-check: с другим текстом число SMS и цена были бы не те.
func (s *smscSender) message(phone, code string) url.Values {
	form := url.Values{
		"phones":  {phone}, // «+» в начале отключает автоисправление номера
		"mes":     {smsText(code)},
		"charset": {"utf-8"},
		"valid":   {fmt.Sprintf("00:%02d", int(otpTTL.Minutes()))}, // после срока кода SMS бесполезна
	}
	if s.cfg.Sender != "" {
		form.Set("sender", s.cfg.Sender)
	}
	return form
}

// Send отправляет код; договор — OtpSender.
func (s *smscSender) Send(ctx context.Context, phone, code string) error {
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		s.log.ErrorContext(ctx, "otp: SMS не отправлена: очередь к SMSC занята")
		return errOTPNotSent
	}

	reply, err := s.call(ctx, smscSendPath, s.message(phone, code))
	if err == nil && reply.ID == nil {
		err = errSMSCUnparsed
	}
	var refusal *smscRefusal
	switch {
	case err == nil:
		s.log.InfoContext(ctx, "otp: SMS принята SMSC")
		return nil
	case errors.Is(err, errSMSCNotConnected):
		s.log.ErrorContext(ctx, "otp: SMS не отправлена: нет соединения с SMSC")
		return errOTPNotSent
	case !errors.As(err, &refusal):
		s.log.WarnContext(ctx, "otp: исход отправки неизвестен, код остаётся действующим", "reason", err.Error())
		return nil
	case refusal.smscError == smscBadPhone || refusal.smscError == smscUndeliverable:
		s.log.InfoContext(ctx, "otp: номер не принимает SMS", "smsc_error", refusal.smscError)
		return errOTPUndeliverable
	default:
		s.log.ErrorContext(ctx, "otp: SMS не отправлена: отказ SMSC", "smsc_error", refusal.smscError, "http_status", refusal.httpStatus)
		return errOTPNotSent
	}
}

// smscReply — поля ответов send.php и balance.php. Одни и те же числа SMSC отдаёт то числом, то строкой: json.Number
// принимает оба вида, id — любой.
type smscReply struct {
	ErrorCode json.Number `json:"error_code"`
	ID        any         `json:"id"`
	Cnt       json.Number `json:"cnt"`
	Cost      json.Number `json:"cost"`
	Balance   json.Number `json:"balance"`
}

// smscRefusal — SMSC точно отказал. Текста его ошибки здесь нет: в нём бывает номер.
type smscRefusal struct {
	smscError  int64 // error_code; 0 — ответ не 200
	httpStatus int
}

func (r *smscRefusal) Error() string {
	return fmt.Sprintf("отказ SMSC: ошибка %d, HTTP %d", r.smscError, r.httpStatus)
}

var (
	// errSMSCNotConnected — соединения не было ни с одним адресом: запрос точно не ушёл.
	errSMSCNotConnected = errors.New("нет соединения с SMSC")
	// errSMSCUnparsed — ответ 200, но в нём нет ни ошибки, ни ожидаемых полей. Сам ответ не приводится: в нём может быть номер.
	errSMSCUnparsed = errors.New("ответ SMSC не разобран")
	errSMSCSilent   = errors.New("SMSC не ответил за срок")
	errSMSCBroken   = errors.New("соединение с SMSC оборвалось до конца ответа")
)

// unclear переводит ошибку после ухода запроса в одну из своих: net/http цитирует в тексте испорченный ответ, а в нём
// может быть номер.
func unclear(err error) error {
	var broken *net.OpError
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		return errSMSCSilent
	case errors.As(err, &broken), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return errSMSCBroken
	default:
		return errSMSCUnparsed
	}
}

// call вызывает метод SMSC. Ошибки: *smscRefusal — точный отказ; errSMSCNotConnected — запрос не ушёл; любая другая —
// исход неизвестен. Резервный адрес пробуется, только если с основным не было соединения: иначе ушли бы две SMS.
func (s *smscSender) call(ctx context.Context, path string, form url.Values) (smscReply, error) {
	form.Set("apikey", s.cfg.APIKey)
	form.Set("fmt", "3")
	body := form.Encode()
	for _, base := range s.bases {
		reply, connected, err := s.post(ctx, base+path, body)
		if connected {
			return reply, err
		}
		s.log.WarnContext(ctx, "smsc: нет соединения", "host", base, "reason", err.Error())
	}
	return smscReply{}, errSMSCNotConnected
}

// post отправляет запрос на один адрес. connected = false — соединения не было, err говорит почему.
func (s *smscSender) post(ctx context.Context, target, body string) (reply smscReply, connected bool, err error) {
	// GotConn срабатывает после рукопожатия TLS: до него запрос точно не ушёл, после — мог уйти.
	var got atomic.Bool
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{GotConn: func(httptrace.GotConnInfo) { got.Store(true) }})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, strings.NewReader(body))
	if err != nil {
		return smscReply{}, false, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := s.transport.RoundTrip(req)
	if err != nil {
		if got.Load() {
			return smscReply{}, true, unclear(err)
		}
		return smscReply{}, false, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return smscReply{}, true, &smscRefusal{httpStatus: resp.StatusCode}
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, smscMaxReply))
	if err != nil {
		return smscReply{}, true, unclear(err)
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return smscReply{}, true, errSMSCUnparsed
	}
	// Ошибка — раньше id: у ошибок 3, 6, 7 и 8 SMSC отдаёт и его.
	if reply.ErrorCode != "" {
		code, err := reply.ErrorCode.Int64()
		if err != nil {
			return smscReply{}, true, errSMSCUnparsed
		}
		if code != 0 {
			return smscReply{}, true, &smscRefusal{smscError: code, httpStatus: resp.StatusCode}
		}
	}
	return reply, true, nil
}
