package internal

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	eventsv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/events/v1"
	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/pkg/config"
	"github.com/CemeteryPlaya/senim-platform/pkg/idem"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

var sixDigits = regexp.MustCompile(`^\d{6}$`)

const wantGlobalSubject = "senim.identity.otp.global_limit_reached"

func TestRequestStoresOnlyHMACFor5Min(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	// Номер в пользовательском виде: 8 700 …
	raw := "8 " + phone[2:5] + " " + phone[5:8] + " " + phone[8:10] + " " + phone[10:]
	res := h.mustRequest(raw, "203.0.113.7")

	if res.GetPhone() != phone {
		t.Fatalf("phone = %q, want %q", res.GetPhone(), phone)
	}
	if !sixDigits.MatchString(res.GetShownCode()) {
		t.Fatalf("shown_code = %q, want 6 digits", res.GetShownCode())
	}
	var hash []byte
	var expires time.Time
	if err := h.pool.QueryRow(context.Background(), `SELECT code_hash, expires_at FROM otp_codes WHERE phone = $1`, phone).Scan(&hash, &expires); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(hash, wantHash(phone, res.GetShownCode())) {
		t.Fatal("в базе не HMAC-SHA256(ключ, otp:v1:телефон:код)")
	}
	if bytes.Contains(hash, []byte(res.GetShownCode())) {
		t.Fatal("код лежит в базе открытым текстом")
	}
	if want := h.clock.now().Add(5 * time.Minute); !expires.Equal(want) || !res.GetExpiresAt().AsTime().Equal(want) {
		t.Fatalf("expires_at = %v / %v, want %v", expires, res.GetExpiresAt().AsTime(), want)
	}
	if got := h.sender.sent(); len(got) != 1 || got[0].phone != phone || got[0].code != res.GetShownCode() {
		t.Fatalf("Send вызван так: %v", got)
	}
}

// Код на экране — при мок-провайдере SMS, в любом окружении вне prod (в prod мок запрещён
// конфигом: TestProdRejectsMockOTP). Настоящий провайдер — код не возвращается; исключение —
// засеянные люди стенда (TestStandSmscSeededStaysOnScreen).
func TestShownCodeOnlyWithMockProvider(t *testing.T) {
	for _, env := range []config.AppEnv{config.Dev, config.Staging} {
		h := newHarness(t, func(c *ServeConfig) { c.Env = env })
		if code := h.mustRequest(newPhone(), "").GetShownCode(); !sixDigits.MatchString(code) {
			t.Fatalf("%s, mock: shown_code = %q, want 6 digits", env, code)
		}
	}
	for name, tune := range map[string]func(*ServeConfig){
		"dev, не mock":     func(c *ServeConfig) { c.OTPProvider = "smsc" },
		"staging, не mock": func(c *ServeConfig) { c.Env, c.OTPProvider = config.Staging, "smsc" },
		// Вторая линия: даже если бы конфиг пропустил мок в prod, код не отдаётся.
		"prod, mock":             func(c *ServeConfig) { c.Env = config.Prod },
		"пустое окружение, mock": func(c *ServeConfig) { c.Env = "" },
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, tune)
			if code := h.mustRequest(newPhone(), "").GetShownCode(); code != "" {
				t.Fatalf("shown_code = %q, want empty", code)
			}
			// SMS всё равно уходит.
			if got := h.sender.sent(); len(got) != 1 || !sixDigits.MatchString(got[0].code) {
				t.Fatalf("Send: %v", got)
			}
		})
	}
}

func TestRejectsNonKZMobile(t *testing.T) {
	h := newHarness(t, nil)
	for _, phone := range []string{"+7 912 000 00 00", "", "abc", "+1 700 000 55 01"} {
		_, err := h.request(phone, "203.0.113.7")
		h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_phone")
	}
	if n := h.count(`SELECT count(*) FROM otp_codes`); n != 0 || len(h.sender.sent()) != 0 {
		t.Fatalf("кодов %d, отправок %d, want 0", n, len(h.sender.sent()))
	}
}

func TestCooldown60s(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	h.mustRequest(phone, "")
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
	if h.codeRows(phone) != 1 {
		t.Fatal("отказанный запрос создал код")
	}
	h.clock.advance(61 * time.Second)
	h.mustRequest(phone, "")
	if h.codeRows(phone) != 2 {
		t.Fatal("после паузы код не выдан")
	}
}

func TestPhoneHourlyLimit5(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	for range 5 {
		h.mustRequest(phone, "")
		h.clock.advance(61 * time.Second)
	}
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	h.clock.advance(time.Hour)
	h.mustRequest(phone, "")
}

func TestIPHourlyLimit(t *testing.T) {
	h := newHarness(t, nil)
	const ip = "203.0.113.7"
	for i := range 20 {
		h.mustRequest(fmt.Sprintf("+770000600%02d", i), ip)
	}
	_, err := h.request("+77000006099", ip)
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	if h.codeRows("+77000006099") != 0 {
		t.Fatal("отказанный по IP запрос создал код")
	}
	h.mustRequest("+77000006099", "198.51.100.1")
}

// IPv6: у абонента обычно целая /64, и полный адрес меняется свободно — лимит считается по /64.
func TestIPHourlyLimitIPv6By64(t *testing.T) {
	h := newHarness(t, nil)
	for i := range 20 {
		h.mustRequest(fmt.Sprintf("+770000610%02d", i), fmt.Sprintf("2001:db8:1:2::%x", i+1))
	}
	_, err := h.request("+77000061099", "2001:db8:1:2:ffff:ffff:ffff:ffff")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	h.mustRequest("+77000061099", "2001:db8:1:3::1")
}

func TestIPLimitKey(t *testing.T) {
	cases := []struct{ ip, want string }{
		{"203.0.113.7", "203.0.113.7"},
		{"2001:db8:1:2::1", "2001:db8:1:2::/64"},
		{"2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"},
		{"2001:db8:1:3::1", "2001:db8:1:3::/64"},
		{"::ffff:203.0.113.7", "203.0.113.7"},
	}
	for _, c := range cases {
		if got := ipLimitKey(c.ip); got != c.want {
			t.Errorf("ipLimitKey(%q) = %q, want %q", c.ip, got, c.want)
		}
	}
	if ipLimitKey("2001:db8:1:2::1") != ipLimitKey("2001:db8:1:2:abcd::9") {
		t.Error("два адреса одной /64 дали разные ключи")
	}
	if ipLimitKey("2001:db8:1:2::1") == ipLimitKey("2001:db8:1:3::1") {
		t.Error("разные /64 дали один ключ")
	}
}

func TestUnknownIPUsesPhoneLimits(t *testing.T) {
	h := newHarness(t, nil)
	for i := range 25 {
		h.mustRequest(fmt.Sprintf("+770000700%02d", i), "")
	}
	if n := h.count(`SELECT count(*) FROM rate_limits WHERE key LIKE 'otp:ip:%'`); n != 0 {
		t.Fatalf("счётчиков IP: %d, want 0", n)
	}
	_, err := h.request("+77000070000", "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
}

func TestPhoneDailyLimit10(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	for range 10 {
		h.mustRequest(phone, "")
		// Минутная пауза и часовое окно истекли — остаётся только суточное.
		if _, err := h.pool.Exec(context.Background(), `DELETE FROM rate_limits WHERE key NOT LIKE '%:day'`); err != nil {
			t.Fatal(err)
		}
	}
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_today")
}

// Лимиты номера берутся из конфигурации: при 2 кодах в час третий запрос отклоняется.
func TestPhoneHourlyLimitFromConfig(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) {
		c.OTPPhoneHourlyLimit = 2
		c.OTPPhoneCooldown = time.Second
	})
	phone := newPhone()
	for range 2 {
		h.mustRequest(phone, "")
		h.clock.advance(2 * time.Second) // пауза в 1 с истекла, часовое окно — нет
	}
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	if h.codeRows(phone) != 2 {
		t.Fatalf("кодов %d, want 2", h.codeRows(phone))
	}
}

func TestPhoneDailyLimitFromConfig(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPPhoneDailyLimit = 2 })
	phone := newPhone()
	for range 2 {
		h.mustRequest(phone, "")
		if _, err := h.pool.Exec(context.Background(), `DELETE FROM rate_limits WHERE key NOT LIKE '%:day'`); err != nil {
			t.Fatal(err)
		}
	}
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_today")
}

// Лимит по адресу берётся из конфигурации: при 2 кодах в час третий запрос с того же IP отклоняется.
func TestIPHourlyLimitFromConfig(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPIPHourlyLimit = 2 })
	const ip = "203.0.113.50"
	h.mustRequest("+77000090001", ip)
	h.mustRequest("+77000090002", ip)
	_, err := h.request("+77000090003", ip)
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	h.mustRequest("+77000090003", "198.51.100.50")
}

func TestGlobalCeiling(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPDailyGlobalLimit = 3 })
	for i := range 3 {
		h.mustRequest(fmt.Sprintf("+770000800%d0", i), fmt.Sprintf("198.51.100.%d", i))
	}
	_, err := h.request("+77000008099", "198.51.100.99")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
	if n := h.count(`SELECT count(*) FROM otp_codes`); n != 3 {
		t.Fatalf("кодов %d, want 3", n)
	}
}

func TestCeilingDefaults500And50(t *testing.T) {
	cfg, err := load(t, serveVars())
	if err != nil {
		t.Fatal(err)
	}
	if cfg.OTPDailyGlobalLimit != 500 || cfg.OTPDailyPrefixLimit != 50 {
		t.Fatalf("потолки по умолчанию %d / %d, want 500 / 50", cfg.OTPDailyGlobalLimit, cfg.OTPDailyPrefixLimit)
	}
}

func TestCeilingSkipsRegisteredUsers(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPDailyGlobalLimit = 2 })
	user := h.registered("+77010008001")
	for i := range 2 {
		h.mustRequest(fmt.Sprintf("+770200080%d0", i), "")
	}
	_, err := h.request("+77020008099", "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")

	h.mustRequest(user, "")
	// Лимиты номера для зарегистрированного по-прежнему действуют.
	_, err = h.request(user, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
}

func TestGlobalCeilingEventOncePerDay(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPDailyGlobalLimit = 1 })
	events := func() int {
		return h.count(`SELECT count(*) FROM outbox WHERE subject = $1`, wantGlobalSubject)
	}
	before := events()
	h.mustRequest("+77020009000", "")
	for i := 1; i <= 3; i++ {
		_, err := h.request(fmt.Sprintf("+770200090%d0", i), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
	}
	if got := events() - before; got != 1 {
		t.Fatalf("событий за сутки %d, want 1", got)
	}
	if n := strings.Count(h.logs.String(), "otp.global_limit_reached"); n != 1 {
		t.Fatalf("предупреждений в логе %d, want 1", n)
	}
	if strings.Contains(h.logs.String(), "770200090") {
		t.Fatal("номер телефона попал в лог")
	}
	// Через сутки потолок снова достигается — новое событие.
	h.clock.advance(25 * time.Hour)
	h.mustRequest("+77020009100", "")
	_, err := h.request("+77020009110", "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
	if got := events() - before; got != 2 {
		t.Fatalf("событий за двое суток %d, want 2", got)
	}
}

func TestPrefixCeiling(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPDailyPrefixLimit = 2 })
	registered := h.registered("+77030001999")
	h.mustRequest("+77030001000", "")
	h.mustRequest("+77030002000", "")

	_, err := h.request("+77030003000", "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
	if h.codeRows("+77030003000") != 0 {
		t.Fatal("отказанный по префиксу запрос создал код")
	}
	// Другой префикс и зарегистрированный номер того же префикса — проходят.
	h.mustRequest("+77040001000", "")
	h.mustRequest(registered, "")
}

func TestPhoneRefusalDoesNotSpendCeiling(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.OTPDailyGlobalLimit = 2 })
	phone := newPhone()
	h.mustRequest(phone, "")
	for range 5 {
		if _, err := h.request(phone, ""); err == nil {
			t.Fatal("повтор прошёл")
		}
	}
	// Отказы по лимиту номера потолок не тронули: второй новый номер ещё проходит.
	h.mustRequest(newPhone(), "")
	var n int
	if err := h.pool.QueryRow(context.Background(), `SELECT count FROM rate_limits WHERE key = 'otp:global:day'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("счётчик потолка %d, want 2", n)
	}
}

func TestOnlyLatestCodeValid(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	first := h.mustRequest(phone, "").GetShownCode()
	h.clock.advance(61 * time.Second)
	second := h.mustRequest(phone, "").GetShownCode()

	// Проверка кода берёт самую свежую строку: это второй код, первый уже не подходит.
	var latest []byte
	if err := h.pool.QueryRow(context.Background(),
		`SELECT code_hash FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`, phone).Scan(&latest); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(latest, wantHash(phone, second)) || bytes.Equal(latest, wantHash(phone, first)) {
		t.Fatal("самая свежая строка не соответствует последнему коду")
	}
	if h.codeRows(phone) != 2 {
		t.Fatal("ожидались две строки кодов")
	}
}

func TestRequestOtpReplaySameKey(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	req := &identityv1.RequestOtpRequest{Phone: phone, ClientIp: "203.0.113.7", IdempotencyKey: "replay-key-1"}
	first, err := h.callAs("web", req)
	if err != nil {
		t.Fatal(err)
	}
	if first.GetShownCode() == "" {
		t.Fatal("при мок-провайдере первый ответ несёт код")
	}
	// Сразу же: без идемпотентности это был бы отказ cooldown.
	again, err := h.callAs("web", proto.Clone(req).(*identityv1.RequestOtpRequest))
	if err != nil {
		t.Fatalf("повтор с тем же ключом: %v", err)
	}
	if !again.GetExpiresAt().AsTime().Equal(first.GetExpiresAt().AsTime()) || again.GetPhone() != first.GetPhone() {
		t.Fatalf("повтор вернул другой ответ: %v vs %v", again, first)
	}
	if again.GetShownCode() != "" {
		t.Fatal("код попал в сохранённый ответ идемпотентности")
	}
	if h.codeRows(phone) != 1 || len(h.sender.sent()) != 1 {
		t.Fatalf("кодов %d, отправок %d, want 1/1", h.codeRows(phone), len(h.sender.sent()))
	}
	// Повтор не расходует лимиты.
	if n := h.count(`SELECT count FROM rate_limits WHERE key = $1`, "otp:phone:"+phone+":cooldown"); n != 1 {
		t.Fatalf("cooldown-счётчик %d, want 1", n)
	}
	// Тот же ключ с другим запросом.
	other := proto.Clone(req).(*identityv1.RequestOtpRequest)
	other.Phone = newPhone()
	_, err = h.callAs("web", other)
	h.wantRefusal(err, connect.CodeInvalidArgument, "idempotency_key_reused")
}

func TestRequestOtpKeyRequired(t *testing.T) {
	h := newHarness(t, nil)
	for _, key := range []string{"", strings.Repeat("k", 129)} {
		_, err := h.callAs("web", &identityv1.RequestOtpRequest{Phone: newPhone(), IdempotencyKey: key})
		h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	}
	if len(h.sender.sent()) != 0 {
		t.Fatal("SMS ушла при неверном ключе")
	}
}

func TestRequestOtpRejectsBadClientIP(t *testing.T) {
	h := newHarness(t, nil)
	for _, ip := range []string{"203.0.113.7:443", "203.0.113.7, 198.51.100.1", "not-an-ip", "203.0.113.256"} {
		_, err := h.callAs("web", &identityv1.RequestOtpRequest{Phone: newPhone(), ClientIp: ip, IdempotencyKey: "bad-ip-" + ip})
		h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	}
	if n := h.count(`SELECT count(*) FROM rate_limits`); n != 0 || len(h.sender.sent()) != 0 {
		t.Fatalf("счётчиков %d, отправок %d, want 0", n, len(h.sender.sent()))
	}
}

func TestIPRefusalDoesNotSpendCeilings(t *testing.T) {
	h := newHarness(t, nil)
	const ip = "203.0.113.9"
	for i := range 20 {
		h.mustRequest(fmt.Sprintf("+770000900%02d", i), ip)
	}
	var global, prefix int
	if err := h.pool.QueryRow(context.Background(), `SELECT count FROM rate_limits WHERE key = 'otp:global:day'`).Scan(&global); err != nil {
		t.Fatal(err)
	}
	if err := h.pool.QueryRow(context.Background(), `SELECT count FROM rate_limits WHERE key = 'otp:prefix:770000:day'`).Scan(&prefix); err != nil {
		t.Fatal(err)
	}
	_, err := h.request("+77000090099", ip)
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	if got := h.count(`SELECT count FROM rate_limits WHERE key = 'otp:global:day'`); got != global {
		t.Fatalf("общий потолок %d -> %d: отказ по IP его расходует", global, got)
	}
	if got := h.count(`SELECT count FROM rate_limits WHERE key = 'otp:prefix:770000:day'`); got != prefix {
		t.Fatalf("потолок префикса %d -> %d: отказ по IP его расходует", prefix, got)
	}
}

// Тот же ключ и тот же запрос при действующем cooldown: сохранённый ответ, а не otp_too_often.
func TestSameKeyDuringCooldownReturnsSavedResponse(t *testing.T) {
	h := newHarness(t, nil)
	req := &identityv1.RequestOtpRequest{Phone: newPhone(), IdempotencyKey: "cooldown-replay-1"}
	first, err := h.callAs("web", req)
	if err != nil {
		t.Fatal(err)
	}
	// Другой ключ в те же секунды — действительно отказ cooldown.
	_, err = h.request(req.GetPhone(), "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
	again, err := h.callAs("web", proto.Clone(req).(*identityv1.RequestOtpRequest))
	if err != nil {
		t.Fatalf("тот же ключ при cooldown: %v", err)
	}
	if !again.GetExpiresAt().AsTime().Equal(first.GetExpiresAt().AsTime()) {
		t.Fatal("вернулся не сохранённый ответ")
	}
}

func TestRequestOtpCallerMustBeWeb(t *testing.T) {
	h := newHarness(t, nil)
	req := func() *identityv1.RequestOtpRequest {
		return &identityv1.RequestOtpRequest{Phone: newPhone(), IdempotencyKey: fmt.Sprintf("caller-%d", h.keySeq.Add(1))}
	}
	for _, caller := range []string{"deal", "operator", ""} {
		_, err := h.callAs(caller, req())
		h.wantRefusal(err, connect.CodePermissionDenied, "caller_forbidden")
	}
	if n := h.count(`SELECT count(*) FROM otp_codes`); n != 0 || len(h.sender.sent()) != 0 {
		t.Fatalf("чужой вызывающий оставил следы: кодов %d, отправок %d", n, len(h.sender.sent()))
	}
	if n := h.count(`SELECT count(*) FROM rate_limits`); n != 0 {
		t.Fatalf("чужой вызывающий расходует лимиты: %d", n)
	}
	if _, err := h.callAs("web", req()); err != nil {
		t.Fatalf("web: %v", err)
	}
}

// smscProvider — настоящие SMS вместо мока: кода в ответе нет, его знает только отправитель.
func smscProvider(c *ServeConfig) { c.OTPProvider = "smsc" }

// Отправка — после коммита: код уже виден другим соединениям, а пул свободен. Внутри транзакции задержка SMSC заняла бы
// пул и остановила весь identity.
func TestCodeCommittedBeforeSend(t *testing.T) {
	h := newHarness(t, smscProvider)
	conn := h.otherConn()
	seen := make(chan error, 1)
	h.sender.onSend(func(ctx context.Context, phone, code string) error {
		seen <- func() error {
			var codes, keys int
			if err := conn.QueryRow(ctx, `SELECT count(*) FROM otp_codes WHERE phone = $1 AND code_hash = $2 AND consumed_at IS NULL`,
				phone, wantHash(phone, code)).Scan(&codes); err != nil {
				return err
			}
			if err := conn.QueryRow(ctx, `SELECT count(*) FROM idempotency`).Scan(&keys); err != nil {
				return err
			}
			if codes != 1 || keys != 1 {
				return fmt.Errorf("другое соединение видит кодов %d, ответов по ключу %d, want 1 и 1", codes, keys)
			}
			if busy := h.pool.Stat().AcquiredConns(); busy != 0 {
				return fmt.Errorf("на время отправки занято соединений пула: %d", busy)
			}
			return nil
		}()
		return nil
	})
	h.mustRequest(newPhone(), "")
	if err := <-seen; err != nil {
		t.Fatal(err)
	}
}

// Точный отказ отправителя, в том числе ошибкой, которой нет в договоре: выдачи как не было. Ключ свободен и пауза снята,
// иначе немедленный повтор получил бы otp_too_often, а web ведёт по нему на шаг «Код уже отправлен» — тупик без кода.
func TestSendFailureLeavesNoCodeAndKeyIsReusable(t *testing.T) {
	for name, cause := range map[string]error{"код не отправлен": errOTPNotSent, "другая ошибка": errors.New("provider down")} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, nil)
			phone := newPhone()
			req := &identityv1.RequestOtpRequest{Phone: phone, IdempotencyKey: "send-fails-1"}
			h.sender.failWith(cause)
			_, err := h.callAs("web", req)
			h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
			if h.codeRows(phone) != 0 {
				t.Fatal("код остался после неудачной отправки")
			}
			h.sender.failWith(nil)
			res, err := h.callAs("web", req)
			if err != nil {
				t.Fatalf("немедленный повтор того же ключа: %v", err)
			}
			if got := h.sender.sent(); len(got) != 1 || got[0].code != res.GetShownCode() || h.codeRows(phone) != 1 {
				t.Fatalf("после повтора: отправок %d, кодов %d, want 1 и 1 с тем же кодом", len(got), h.codeRows(phone))
			}
		})
	}
}

// Возврат снимает паузу вместе с началом её окна: отказ в T0, удачный повтор в T0+50 с — следующая SMS не раньше чем через
// минуту после удачной, а не после отказа. Ключ паузы у возврата и у лимитов один, какой бы ни была приставка.
func TestCooldownRestartsAfterRefusal(t *testing.T) {
	for name, tune := range map[string]func(*ServeConfig){
		"стенд, мок":  nil,
		"стенд, SMSC": smscProvider,
		"prod, SMSC":  func(c *ServeConfig) { c.Env, c.OTPProvider = config.Prod, "smsc" },
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, tune)
			phone := newPhone()
			h.sender.failWith(errOTPNotSent)
			_, err := h.request(phone, "")
			h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
			h.sender.failWith(nil)
			h.clock.advance(50 * time.Second)
			h.mustRequest(phone, "")
			h.clock.advance(20 * time.Second)
			_, err = h.request(phone, "")
			h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
			h.clock.advance(41 * time.Second)
			h.mustRequest(phone, "")
		})
	}
}

func TestUndeliverable(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.sender.failWith(errOTPUndeliverable)
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeInvalidArgument, "otp_undeliverable")
	if h.codeRows(phone) != 0 {
		t.Fatal("код остался, хотя SMS на номер не приходят")
	}
	h.sender.failWith(nil)
	h.mustRequest(phone, "") // пауза снята: человек мог попросить оператора снять запрет
}

// Отказ при повторной отправке: у человека на руках прежняя SMS, и её код снова действует — сколько бы раз подряд ни
// отказали.
func TestRefusedResendRevivesPreviousCode(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.mustRequest(phone, "")
	first := h.sender.lastTo(t, phone)
	h.clock.advance(61 * time.Second)
	for _, cause := range []error{errOTPNotSent, errOTPUndeliverable} {
		h.sender.failWith(cause)
		if _, err := h.request(phone, ""); err == nil {
			t.Fatalf("%v: ответ — успех", cause)
		}
	}
	if n := h.codeRows(phone); n != 1 {
		t.Fatalf("кодов %d, want 1: неотправленные должны исчезнуть", n)
	}
	if _, err := h.verify(phone, first, verifyIP); err != nil {
		t.Fatalf("вход по прежнему коду: %v", err)
	}
}

// Удачный повтор после отказа снова гасит прежний код: действует только последний отправленный.
func TestResendAfterRefusalRetiresPreviousCode(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.mustRequest(phone, "")
	first := h.sender.lastTo(t, phone)
	h.clock.advance(61 * time.Second)
	h.sender.failWith(errOTPNotSent)
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
	h.sender.failWith(nil)
	h.mustRequest(phone, "")
	second := h.sender.lastTo(t, phone)
	if n := h.count(`SELECT count(*) FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL`, phone); n != 1 {
		t.Fatalf("действующих кодов %d, want 1", n)
	}
	if first != second {
		_, err = h.verify(phone, first, verifyIP)
		h.wantRefusal(err, connect.CodeInvalidArgument, "otp_wrong_code")
	}
	if _, err := h.verify(phone, second, verifyIP); err != nil {
		t.Fatalf("вход по последнему коду: %v", err)
	}
}

// Возврат не оживляет истёкший код и код, по которому уже вошли.
func TestExpiredCodeNotRevived(t *testing.T) {
	h := newHarness(t, smscProvider)
	expired, used := newPhone(), newPhone()
	h.mustRequest(expired, "")
	h.mustRequest(used, "")
	if _, err := h.verify(used, h.sender.lastTo(t, used), verifyIP); err != nil {
		t.Fatal(err)
	}
	h.clock.advance(otpTTL + time.Second)
	h.sender.failWith(errOTPNotSent)
	for name, phone := range map[string]string{"истёкший": expired, "использованный": used} {
		_, err := h.request(phone, "")
		h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
		if n := h.count(`SELECT count(*) FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL`, phone); n != 0 {
			t.Errorf("%s код ожил", name)
		}
		_, err = h.verify(phone, h.sender.lastTo(t, phone), verifyIP)
		h.wantRefusal(err, connect.CodeInvalidArgument, "otp_expired")
	}
}

// Пока SMS «в пути», номеру выдали ещё один код: возврат его не трогает и прежний не оживляет — действующий код у номера
// всегда один.
func TestRevertLeavesNewerCodeAlone(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.mustRequest(phone, "")
	h.clock.advance(61 * time.Second)
	h.sender.onSend(func(ctx context.Context, _, _ string) error {
		h.sender.onSend(nil)
		h.clock.advance(61 * time.Second)
		if _, err := h.callWith(ctx, "web", &identityv1.RequestOtpRequest{Phone: phone, IdempotencyKey: "newer-code-1"}); err != nil {
			t.Errorf("запрос во время отправки: %v", err)
		}
		return errOTPNotSent
	})
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
	if n := h.count(`SELECT count(*) FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL`, phone); n != 1 {
		t.Fatalf("действующих кодов %d, want 1", n)
	}
	if _, err := h.verify(phone, h.sender.lastTo(t, phone), verifyIP); err != nil {
		t.Fatalf("вход по последнему коду: %v", err)
	}
}

type otpResult struct {
	res *identityv1.RequestOtpResponse
	err error
}

// Повтор того же ключа, пока SMS «в пути» (web не дождался ответа): сохранённый ответ сразу, второй SMS нет.
func TestReplayDuringSendDoesNotResend(t *testing.T) {
	h := newHarness(t, smscProvider)
	started, release := make(chan struct{}, 2), make(chan struct{})
	h.sender.onSend(func(ctx context.Context, _, _ string) error {
		started <- struct{}{}
		select {
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	req := &identityv1.RequestOtpRequest{Phone: newPhone(), ClientIp: "203.0.113.7", IdempotencyKey: "replay-in-flight-1"}
	first := make(chan otpResult, 1)
	go func() {
		res, err := h.callAs("web", req)
		first <- otpResult{res, err}
	}()
	<-started
	again, err := h.callAs("web", proto.Clone(req).(*identityv1.RequestOtpRequest))
	close(release)
	if err != nil {
		t.Fatalf("повтор во время отправки: %v", err)
	}
	r := <-first
	if r.err != nil {
		t.Fatalf("первый вызов: %v", r.err)
	}
	if again.GetPhone() != req.GetPhone() || !again.GetExpiresAt().AsTime().Equal(r.res.GetExpiresAt().AsTime()) {
		t.Fatalf("повтор вернул другой ответ: %v и %v", again, r.res)
	}
	if len(started) != 0 || len(h.sender.sent()) != 1 || h.codeRows(req.GetPhone()) != 1 {
		t.Fatalf("отправок %d, кодов %d, want 1 и 1", len(h.sender.sent()), h.codeRows(req.GetPhone()))
	}
}

// Вызов уже миновал первую проверку ключа, и только потом код по этому ключу выдал другой вызов: SMS отправляет тот, кто
// выдал код, а не оба. Лимит к этому времени исчерпан — тоже сохранённый ответ, а не отказ.
func TestReplayInsideTransactionDoesNotSend(t *testing.T) {
	t.Run("лимит пропускает", func(t *testing.T) { replayInsideTransaction(t, false) })
	t.Run("лимит исчерпан", func(t *testing.T) { replayInsideTransaction(t, true) })
}

func replayInsideTransaction(t *testing.T, limitSpent bool) {
	h := newHarness(t, smscProvider)
	ctx := context.Background()
	const ip = "203.0.113.77"
	req := &identityv1.RequestOtpRequest{Phone: newPhone(), ClientIp: ip, IdempotencyKey: "replay-inside-1"}

	// Счётчик адреса держит чужая транзакция: вызов ждёт на лимитах, то есть уже после проверки ключа.
	limits, err := h.otherConn().Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = limits.Rollback(ctx) }()
	if _, err := limits.Exec(ctx, `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, $3)`, "otp:sms:ip:"+ip, h.clock.now(), ipHourly); err != nil {
		t.Fatal(err)
	}
	waiting := make(chan otpResult, 1)
	go func() {
		res, err := h.callAs("web", req)
		waiting <- otpResult{res, err}
	}()
	probe := h.otherConn()
	h.eventually("вызов ждёт на счётчике адреса", func() bool {
		var n int
		if err := probe.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%rate_limits%'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n > 0
	})

	saved := &identityv1.RequestOtpResponse{Phone: req.GetPhone(), ExpiresAt: timestamppb.New(h.clock.now().Add(time.Minute))}
	issuer, err := h.otherConn().Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := idem.Do(ctx, issuer, identityv1connect.IdentityServiceRequestOtpProcedure, req.GetIdempotencyKey(), req, saved, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	if err := issuer.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	finish := limits.Rollback
	if limitSpent {
		finish = limits.Commit
	}
	if err := finish(ctx); err != nil {
		t.Fatal(err)
	}

	r := <-waiting
	if r.err != nil || !r.res.GetExpiresAt().AsTime().Equal(saved.GetExpiresAt().AsTime()) {
		t.Fatalf("вернулся не сохранённый ответ: %v, %v", r.res, r.err)
	}
	if len(h.sender.sent()) != 0 || h.codeRows(req.GetPhone()) != 0 {
		t.Fatalf("отправок %d, кодов %d, want 0", len(h.sender.sent()), h.codeRows(req.GetPhone()))
	}
}

// Два запроса кода на один номер сразу (две вкладки): SMS одна, второй получает паузу.
func TestParallelRequestsSendOneSMS(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	started, release := make(chan struct{}, 2), make(chan struct{})
	h.sender.onSend(func(ctx context.Context, _, _ string) error {
		started <- struct{}{}
		select {
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	first := make(chan otpResult, 1)
	go func() {
		res, err := h.request(phone, "")
		first <- otpResult{res, err}
	}()
	<-started
	_, err := h.request(phone, "")
	close(release)
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
	if r := <-first; r.err != nil {
		t.Fatal(r.err)
	}
	if len(h.sender.sent()) != 1 || h.codeRows(phone) != 1 {
		t.Fatalf("отправок %d, кодов %d, want 1 и 1", len(h.sender.sent()), h.codeRows(phone))
	}
}

// goneCaller вызывает RequestOtp и уходит, пока SMS «в пути»; outcome — чем кончилась отправка после его ухода.
func (h *harness) goneCaller(phone string, outcome error) {
	h.t.Helper()
	started, gone := make(chan struct{}), make(chan struct{})
	h.sender.onSend(func(ctx context.Context, _, _ string) error {
		close(started)
		<-gone
		select {
		case <-ctx.Done(): // отмена вызова оборвала бы отправку
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
			return outcome
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	returned := make(chan error, 1)
	go func() {
		_, err := h.callWith(ctx, "web", &identityv1.RequestOtpRequest{Phone: phone, IdempotencyKey: h.key()})
		returned <- err
	}()
	<-started
	cancel()
	if err := <-returned; err == nil {
		h.t.Fatal("вызов завершился раньше, чем вызывающий ушёл")
	}
	close(gone)
}

// Вызывающий ушёл во время отправки: SMS всё равно уходит, и код из неё действует.
func TestCallerGoneStillSends(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.goneCaller(phone, nil)
	h.eventually("SMS отправлена", func() bool { return len(h.sender.sent()) == 1 })
	if _, err := h.verify(phone, h.sender.lastTo(t, phone), verifyIP); err != nil {
		t.Fatalf("вход по коду из SMS: %v", err)
	}
}

// Вызывающий ушёл, а отправитель отказал: возврат от его отмены не зависит, и прежний код снова действует.
func TestCallerGoneStillReverts(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.mustRequest(phone, "")
	first := h.sender.lastTo(t, phone)
	h.clock.advance(61 * time.Second)
	h.goneCaller(phone, errOTPNotSent)
	h.eventually("выдача отменена", func() bool { return h.codeRows(phone) == 1 })
	if _, err := h.verify(phone, first, verifyIP); err != nil {
		t.Fatalf("вход по прежнему коду: %v", err)
	}
}

// Отказ снимает только паузу: часовой счётчик растёт, и бесконечно дёргать провайдера нельзя.
func TestHourlyLimitStaysAfterRefusal(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	h.sender.failWith(errOTPNotSent)
	for range phoneHourly {
		_, err := h.request(phone, "")
		h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
	}
	h.sender.failWith(nil)
	_, err := h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	if n := h.count(`SELECT count(*) FROM rate_limits WHERE key LIKE '%:day'`); n == 0 {
		t.Fatal("суточные счётчики сброшены вместе с паузой")
	}
}

// Не удался и возврат (строку кода держит чужая транзакция): ответ тот же и вовремя, в журнале — ERROR. Код, который
// никому не отправлен, истечёт сам.
func TestRevertFailureStillAnswers(t *testing.T) {
	h := newHarness(t, smscProvider)
	phone := newPhone()
	conn := h.otherConn()
	locked := make(chan pgx.Tx, 1)
	h.sender.onSend(func(ctx context.Context, phone, _ string) error {
		tx, err := conn.Begin(ctx)
		if err != nil {
			return nil // отправка «удалась»: тест упадёт на ожидании отказа
		}
		if _, err := tx.Exec(ctx, `SELECT 1 FROM otp_codes WHERE phone = $1 FOR UPDATE`, phone); err != nil {
			return nil
		}
		locked <- tx
		return errOTPNotSent
	})
	start := time.Now()
	_, err := h.request(phone, "")
	took := time.Since(start)
	h.wantRefusal(err, connect.CodeFailedPrecondition, "otp_send_failed")
	if err := (<-locked).Rollback(context.Background()); err != nil {
		t.Fatal(err)
	}
	if took < revertBudget || took > 5*time.Second { // 5 с — дедлайн web
		t.Errorf("ответ через %s: возврат должен ждать не дольше %s", took, revertBudget)
	}
	if h.codeRows(phone) != 1 {
		t.Fatal("возврат удался: тест не проверяет сбой")
	}
	if !strings.Contains(h.logs.String(), `"level":"ERROR"`) {
		t.Fatalf("сбой возврата не попал в журнал: %s", h.logs.String())
	}
}

// Срок отправки — от дедлайна вызывающего по настоящим часам: после неё ещё нужно успеть отменить выдачу и ответить.
func TestSendTimeout(t *testing.T) {
	if got := sendTimeout(context.Background()); got != sendBudget {
		t.Errorf("без дедлайна: %s, want %s", got, sendBudget)
	}
	for left, want := range map[time.Duration]time.Duration{
		10 * time.Second:       sendBudget,
		3 * time.Second:        3*time.Second - sendReserve,
		500 * time.Millisecond: 500*time.Millisecond - sendReserve,
	} {
		ctx, cancel := context.WithTimeout(context.Background(), left)
		got := sendTimeout(ctx)
		cancel()
		if got > want || got < want-time.Second {
			t.Errorf("до дедлайна %s: %s, want около %s", left, got, want)
		}
	}
}

// Отправитель получает свой срок и не видит отмены вызывающего; времени не осталось — точный отказ без обращения к сети.
func TestSendOtpContext(t *testing.T) {
	sender := &fakeSender{}
	svc := NewService(nil, ServeConfig{}, sender, nil, slog.New(slog.DiscardHandler))
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	cancel()
	left := make(chan time.Duration, 1)
	sender.onSend(func(ctx context.Context, _, _ string) error {
		deadline, _ := ctx.Deadline()
		left <- time.Until(deadline)
		return ctx.Err()
	})
	if err := svc.sendOtp(ctx, "+77001234567", "123456"); err != nil {
		t.Fatalf("вызывающий ушёл: %v, want nil", err)
	}
	if got := <-left; got > sendBudget || got < sendBudget-time.Second {
		t.Errorf("срок отправки %s, want около %s", got, sendBudget)
	}

	ctx, cancel = context.WithTimeout(context.Background(), sendReserve/2)
	defer cancel()
	if err := svc.sendOtp(ctx, "+77001234567", "123456"); !errors.Is(err, errOTPNotSent) {
		t.Fatalf("времени нет: %v, want errOTPNotSent", err)
	}
	if n := len(sender.sent()); n != 1 {
		t.Fatalf("вызовов Send %d, want 1: без времени отправлять нечем", n)
	}
}

// weakStandLimits — открытый стенд с настоящими SMS: его лимиты почти сняты, чтобы тестировщики не ждали.
func weakStandLimits(c *ServeConfig) {
	c.OTPProvider = "smsc"
	c.OTPPhoneCooldown = time.Second
	c.OTPPhoneHourlyLimit, c.OTPPhoneDailyLimit, c.OTPIPHourlyLimit = 100_000, 100_000, 100_000
	c.OTPDailyPrefixLimit, c.OTPDailyGlobalLimit = 100_000, 100_000
}

// Номера засеянных людей могут принадлежать посторонним: SMS им не уходит, код — на экране, вход работает.
func TestStandSmscSeededStaysOnScreen(t *testing.T) {
	for _, env := range []config.AppEnv{config.Dev, config.Staging} {
		t.Run(string(env), func(t *testing.T) {
			h := newHarness(t, func(c *ServeConfig) { weakStandLimits(c); c.Env = env })
			phone := h.seededUser(identityv1.Role_ROLE_CLIENT, identityv1.Role_ROLE_CLIENT).GetPhone()
			code := h.mustRequest(phone, "").GetShownCode()
			if !sixDigits.MatchString(code) {
				t.Fatalf("shown_code = %q, want 6 цифр", code)
			}
			if n := len(h.sender.sent()); n != 0 {
				t.Fatalf("отправок %d, want 0: SMS ушла бы постороннему", n)
			}
			if _, err := h.verify(phone, code, verifyIP); err != nil {
				t.Fatalf("вход по коду с экрана: %v", err)
			}
		})
	}
}

// Остальным — SMS, а кода на экране нет: иначе стенд пускал бы в аккаунт любого по номеру.
func TestStandSmscUnknownGetsSMS(t *testing.T) {
	for _, env := range []config.AppEnv{config.Dev, config.Staging} {
		t.Run(string(env), func(t *testing.T) {
			h := newHarness(t, func(c *ServeConfig) { weakStandLimits(c); c.Env = env })
			for name, phone := range map[string]string{"нет в базе": newPhone(), "вошёл сам, не из сида": h.registered(newPhone())} {
				if code := h.mustRequest(phone, "").GetShownCode(); code != "" {
					t.Errorf("%s: код показан на экране", name)
				}
				if _, err := h.verify(phone, h.sender.lastTo(t, phone), verifyIP); err != nil {
					t.Errorf("%s: вход по коду из SMS: %v", name, err)
				}
			}
		})
	}
}

// Настоящие SMS оплачивает владелец: почти снятые лимиты стенда их не касаются — действуют умолчания.
func TestStandSmscLimitsNotWeaker(t *testing.T) {
	// Префикс свой у каждого случая: 770500, 770501…
	phone := func(prefix, n int) string { return fmt.Sprintf("+7705%02d%05d", prefix, n) }
	tooOften := func(h *harness, phone string) {
		h.t.Helper()
		_, err := h.request(phone, "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
	}
	t.Run("пауза", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		h.mustRequest(phone(0, 1), "")
		h.clock.advance(59 * time.Second)
		tooOften(h, phone(0, 1))
		h.clock.advance(2 * time.Second)
		h.mustRequest(phone(0, 1), "")
	})
	t.Run("в час на номер", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		for range phoneHourly {
			h.mustRequest(phone(1, 1), "")
			h.clock.advance(61 * time.Second)
		}
		_, err := h.request(phone(1, 1), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	})
	t.Run("в сутки на номер", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		for range phoneDaily {
			h.mustRequest(phone(2, 1), "")
			if _, err := h.pool.Exec(context.Background(), `DELETE FROM rate_limits WHERE key NOT LIKE '%:day'`); err != nil {
				t.Fatal(err)
			}
		}
		_, err := h.request(phone(2, 1), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_today")
	})
	t.Run("в час с адреса", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		for i := range ipHourly {
			h.mustRequest(phone(3, i), "203.0.113.30")
		}
		_, err := h.request(phone(3, 99), "203.0.113.30")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	})
	t.Run("в сутки на префикс", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		for i := range defaultDailyPrefixLimit {
			h.mustRequest(phone(4, i), "")
		}
		_, err := h.request(phone(4, 99), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
		h.mustRequest(phone(5, 1), "")
	})
	t.Run("в сутки всего", func(t *testing.T) {
		h := newHarness(t, weakStandLimits)
		if _, err := h.pool.Exec(context.Background(), `INSERT INTO rate_limits (key, window_start, count) VALUES ('otp:sms:global:day', $1, $2)`,
			h.clock.now(), defaultDailyGlobalLimit-1); err != nil {
			t.Fatal(err)
		}
		h.mustRequest(phone(6, 1), "")
		_, err := h.request(phone(6, 2), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_global_limit")
		// Оператору и журналу — предел, который сработал, а не почти снятый предел стенда.
		events := outboxEvents(h, wantGlobalSubject, func() *eventsv1.OtpGlobalLimitReached { return &eventsv1.OtpGlobalLimitReached{} })
		if len(events) == 0 {
			t.Fatal("события об общем потолке нет")
		}
		if got := events[len(events)-1].GetLimit(); got != defaultDailyGlobalLimit {
			t.Errorf("в событии предел %d, want %d", got, defaultDailyGlobalLimit)
		}
		if !strings.Contains(h.logs.String(), fmt.Sprintf(`"limit":%d`, defaultDailyGlobalLimit)) {
			t.Errorf("в журнале нет действующего предела: %s", h.logs.String())
		}
	})
	t.Run("более строгое из настроенного остаётся", func(t *testing.T) {
		h := newHarness(t, func(c *ServeConfig) {
			weakStandLimits(c)
			c.OTPPhoneHourlyLimit = 2
			c.OTPPhoneCooldown = 2 * time.Minute
		})
		h.mustRequest(phone(7, 1), "")
		h.clock.advance(61 * time.Second)
		tooOften(h, phone(7, 1))
		h.clock.advance(60 * time.Second)
		h.mustRequest(phone(7, 1), "")
		h.clock.advance(121 * time.Second)
		_, err := h.request(phone(7, 1), "")
		h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	})
}

// Тестировщики входят засеянными людьми с одного адреса сколько угодно — настоящим SMS с него это не мешает, и наоборот.
func TestStandSmscSeededDoNotSpendSmsLimits(t *testing.T) {
	h := newHarness(t, weakStandLimits)
	const ip = "203.0.113.31"
	seeded := h.seededUser(identityv1.Role_ROLE_CLIENT, identityv1.Role_ROLE_CLIENT).GetPhone()
	for range 30 {
		h.mustRequest(seeded, ip)
		h.clock.advance(2 * time.Second)
	}
	for i := range ipHourly {
		h.mustRequest(fmt.Sprintf("+7706%07d", i), ip)
	}
	_, err := h.request("+77060000099", ip)
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_many_requests")
	h.mustRequest(seeded, ip)
}

// В prod засеянных нет, и до лимитов база пользователей не читается: отказ по паузе приходит, даже когда таблица занята.
func TestProdSmscDoesNotReadSeeded(t *testing.T) {
	h := newHarness(t, func(c *ServeConfig) { c.Env, c.OTPProvider = config.Prod, "smsc" })
	ctx := context.Background()
	phone := newPhone()
	if _, err := h.q.UpsertSeedUser(ctx, store.UpsertSeedUserParams{Phone: phone, Roles: []string{"CLIENT"}, DefaultRole: "CLIENT", Now: pgtype.Timestamptz{Time: h.clock.now(), Valid: true}}); err != nil {
		t.Fatal(err)
	}
	if code := h.mustRequest(phone, "").GetShownCode(); code != "" {
		t.Fatal("в prod код показан на экране")
	}
	if len(h.sender.sent()) != 1 {
		t.Fatal("в prod SMS не ушла")
	}
	owner, err := pgx.Connect(ctx, pgEnv.OwnerDSN("identity"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = owner.Close(ctx) }()
	tx, err := owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `LOCK TABLE users IN ACCESS EXCLUSIVE MODE`); err != nil {
		t.Fatal(err)
	}
	_, err = h.request(phone, "")
	h.wantRefusal(err, connect.CodeResourceExhausted, "otp_too_often")
}
