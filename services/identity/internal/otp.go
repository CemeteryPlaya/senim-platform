package internal

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"net/netip"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	eventsv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/events/v1"
	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/pkg/dbx"
	"github.com/CemeteryPlaya/senim-platform/pkg/idem"
	"github.com/CemeteryPlaya/senim-platform/pkg/outbox"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

const (
	otpTTL = 5 * time.Minute
	// maxIdempotencyKey — предел длины ключа идемпотентности (global-constraints).
	maxIdempotencyKey = 128
	// webCaller — единственный сервис, которому открыт RequestOtp.
	webCaller = "web"

	day  = 24 * time.Hour
	hour = time.Hour

	globalLimitSubject = "senim.identity.otp.global_limit_reached"
)

// Сроки отправки. Отправка, отмена выдачи и ответ вместе укладываются в дедлайн web (5 с).
const (
	// sendBudget — вся отправка кода: очередь, основной и резервный адрес.
	sendBudget = 4 * time.Second
	// sendReserve — сколько от дедлайна вызывающего оставить на отмену выдачи и ответ.
	sendReserve = 600 * time.Millisecond
	// revertBudget — отмена выдачи (revertOtp).
	revertBudget = time.Second
)

// Умолчания лимитов запроса кода (настраиваются IDENTITY_OTP_PHONE_*; в prod слабее нельзя),
// перенесены один к одному из apps/web/src/modules/identity/otp.ts:
// повтор — раз в минуту; на номер — 5 кодов в час и 10 в сутки (с любых IP); с одного IP —
// 20 запросов в час. IP неизвестен (пуст) — лимиты по IP не применяются: общий ключ
// дал бы один лимит на всех.
// Номерам без пользователя (новые регистрации) — ещё суточные потолки на префикс номера
// (первые 6 цифр) и общий: рассылка по множеству номеров с множества адресов упирается в
// них, а не в счёт за SMS. Зарегистрированных потолки не касаются.
const (
	phoneCooldown = time.Minute
	phoneHourly   = 5
	phoneDaily    = 10
	ipHourly      = 20
)

// RequestOtp выдаёт новый код на номер и отправляет его. Порядок: вызывающий, повтор по
// ключу, лимиты (отдельными командами: отказанный запрос тоже засчитывается), транзакция с
// кодом и ответом по ключу, коммит — и только потом отправка. Внутри транзакции SMSC держал бы
// соединение пула до sendBudget, и его задержка остановила бы весь identity.
//
// Код точно не отправлен — выдача отменяется (revertOtp), и вызывающий получает
// otp_undeliverable или otp_send_failed. Исход неизвестен (запрос ушёл, ответа нет) — это
// успех: код в базе совпадает с кодом в SMS; не дошла — человек запросит новый через минуту.
//
// Повтор того же ключа при действующем cooldown: лимиты стоят после Lookup, поэтому при
// отказе по лимиту (ResourceExhausted) Lookup повторяется ещё раз — если первый вызов с
// этим ключом успел завершиться, возвращается его сохранённый ответ, а не отказ.
// Остаётся окно: два вызова с одним ключом одновременно в фазе лимитов (оба прошли первый
// Lookup, ни один не дошёл до Do). Это допустимо: один ключ параллельно бывает только при
// повторе web после дедлайна, двойной клик даёт разные ключи, а двойного эффекта быть не
// может (Do выполняет fn один раз на ключ, и SMS шлёт только тот, чья fn выполнилась); худший
// исход — отказ по лимиту вместо ответа.
//
// Повтор ключа, пока SMS ещё отправляется, и повтор после падения процесса между коммитом и
// отправкой получают сохранённый ответ «код отправлен», хотя SMS может не прийти: новый код —
// через минуту.
func (s *Service) RequestOtp(ctx context.Context, req *identityv1.RequestOtpRequest) (*identityv1.RequestOtpResponse, error) {
	if err := requireCaller(ctx, webCaller); err != nil {
		return nil, err
	}
	key := req.GetIdempotencyKey()
	if key == "" || len(key) > maxIdempotencyKey {
		return nil, rpcError(connect.CodeInvalidArgument, "invalid_request", nil)
	}
	phone, ok := parsePhone(req.GetPhone())
	if !ok {
		return nil, rpcError(connect.CodeInvalidArgument, "invalid_phone", nil)
	}
	ip, ok := parseClientIP(req.GetClientIp())
	if !ok {
		return nil, rpcError(connect.CodeInvalidArgument, "invalid_request", nil)
	}

	// Повтор после успеха возвращает сохранённый ответ и не упирается в лимиты.
	const method = identityv1connect.IdentityServiceRequestOtpProcedure
	saved := &identityv1.RequestOtpResponse{}
	found, err := idem.Lookup(ctx, s.pool, method, key, req, saved)
	if errors.Is(err, idem.ErrKeyReused) {
		return nil, rpcError(connect.CodeInvalidArgument, "idempotency_key_reused", nil)
	}
	if err != nil {
		// Побочных эффектов ещё нет: «повторите» — правда (см. документацию server.Run).
		s.log.ErrorContext(ctx, "otp: проверка ключа идемпотентности", "err", err)
		return nil, connect.NewError(connect.CodeUnavailable, "unavailable")
	}
	if found {
		return saved, nil
	}

	route, err := s.routeOtp(ctx, phone)
	if err != nil {
		// Лимиты не тронуты, кода нет: «повторите» — правда.
		s.log.ErrorContext(ctx, "otp: поиск пользователя", "err", err)
		return nil, connect.NewError(connect.CodeUnavailable, "unavailable")
	}
	if err := s.enforceLimits(ctx, phone, ip, route); err != nil {
		if connect.CodeOf(err) == connect.CodeResourceExhausted {
			again := &identityv1.RequestOtpResponse{}
			if found, lerr := idem.Lookup(ctx, s.pool, method, key, req, again); lerr == nil && found {
				return again, nil
			}
		}
		return nil, err
	}

	resp := &identityv1.RequestOtpResponse{}
	var issued issuedOtp
	replayed := false
	err = dbx.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		var err error
		replayed, err = idem.Do(ctx, tx, method, key, req, resp, func() error {
			code, err := newOtpCode()
			if err != nil {
				return err
			}
			expiresAt := s.now().Add(otpTTL)
			// Действует только последний выданный код: прежние гасятся в этой же транзакции.
			q := store.New(tx)
			retired, err := q.RetireOtpCodes(ctx, store.RetireOtpCodesParams{Phone: phone, Now: pgtype.Timestamptz{Time: s.now(), Valid: true}})
			if err != nil {
				return fmt.Errorf("гашение прежних кодов: %w", err)
			}
			id, err := q.InsertOtpCode(ctx, store.InsertOtpCodeParams{
				Phone:     phone,
				CodeHash:  otpHash(s.cfg.OTPHMACKey, phone, code),
				ExpiresAt: pgtype.Timestamptz{Time: expiresAt, Valid: true},
				CreatedAt: pgtype.Timestamptz{Time: s.now(), Valid: true},
			})
			if err != nil {
				return fmt.Errorf("запись кода: %w", err)
			}
			issued = issuedOtp{id: id, code: code, retired: retired}
			// В идемпотентный ответ код не попадает: повтор вернёт его пустым.
			resp.Phone = phone
			resp.ExpiresAt = timestamppb.New(expiresAt)
			return nil
		})
		return err
	})
	if errors.Is(err, idem.ErrKeyReused) {
		return nil, rpcError(connect.CodeInvalidArgument, "idempotency_key_reused", nil)
	}
	if err != nil {
		// Лимиты уже засчитаны: Unavailable здесь запрещён.
		s.log.ErrorContext(ctx, "otp: выдача кода", "err", err)
		return nil, internalError()
	}
	if replayed {
		return resp, nil // код выдал другой вызов с этим ключом, он его и отправляет
	}

	if !route.seeded {
		if err := s.sendOtp(ctx, phone, issued.code); err != nil {
			s.revertOtp(ctx, method, key, route.limits.cooldownKey(phone), issued)
			if errors.Is(err, errOTPUndeliverable) {
				return nil, rpcError(connect.CodeInvalidArgument, "otp_undeliverable", nil)
			}
			// Не Unavailable: его повторил бы Envoy.
			return nil, rpcError(connect.CodeFailedPrecondition, "otp_send_failed", nil)
		}
	}
	out, _ := proto.Clone(resp).(*identityv1.RequestOtpResponse)
	if s.showsOtpCode(route) {
		out.ShownCode = issued.code
	}
	return out, nil
}

// issuedOtp — что записала транзакция выдачи: по этим данным код отправляется, а выдача отменяется.
type issuedOtp struct {
	id      uuid.UUID
	code    string
	retired []uuid.UUID // прежние коды, погашенные этой выдачей
}

// sendTimeout — срок отправки: sendBudget или остаток до дедлайна вызывающего без sendReserve. Дедлайн — по настоящим
// часам, а не по s.now().
func sendTimeout(ctx context.Context) time.Duration {
	deadline, ok := ctx.Deadline()
	if !ok {
		return sendBudget
	}
	return min(sendBudget, time.Until(deadline)-sendReserve)
}

// sendOtp отдаёт код отправителю. Уход вызывающего отправку не обрывает: код уже в базе, а оборванный запрос мог успеть
// дойти до SMSC.
func (s *Service) sendOtp(ctx context.Context, phone, code string) error {
	budget := sendTimeout(ctx) // до WithoutCancel: дедлайна после него уже нет
	if budget <= 0 {
		s.log.ErrorContext(ctx, "otp: код не отправлен: до дедлайна вызывающего не осталось времени")
		return errOTPNotSent
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), budget)
	defer cancel()
	err := s.sender.Send(ctx, phone, code)
	if err != nil && !errors.Is(err, errOTPNotSent) && !errors.Is(err, errOTPUndeliverable) {
		s.log.ErrorContext(ctx, "otp: отправка кода", "err", err)
	}
	return err
}

// revertOtp отменяет выдачу, код которой точно не отправлен: кода и ответа по ключу нет, прежний код снова действует,
// пауза «раз в минуту» снята. С паузой немедленный повтор получил бы otp_too_often, а web ведёт по нему на шаг «Код уже
// отправлен» — тупик без кода. Часовые и суточные счётчики остаются: иначе отказы не ограничивали бы число обращений к
// провайдеру.
//
// Срок свой: ушедший вызывающий не должен оставить номер без действующего кода. Не удалось — ответ не меняется: код,
// который никому не отправлен, истечёт сам.
func (s *Service) revertOtp(ctx context.Context, method, key, cooldownKey string, issued issuedOtp) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), revertBudget)
	defer cancel()
	err := dbx.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		if err := q.DeleteOtpCode(ctx, issued.id); err != nil {
			return fmt.Errorf("удаление кода: %w", err)
		}
		if _, err := q.ReviveOtpCodes(ctx, store.ReviveOtpCodesParams{Ids: issued.retired, Now: pgtype.Timestamptz{Time: s.now(), Valid: true}}); err != nil {
			return fmt.Errorf("возврат прежних кодов: %w", err)
		}
		if err := q.ReleaseRateLimit(ctx, cooldownKey); err != nil {
			return fmt.Errorf("снятие паузы: %w", err)
		}
		return idem.Forget(ctx, tx, method, key)
	})
	if err != nil {
		s.log.ErrorContext(ctx, "otp: отмена выдачи не удалась", "err", err)
	}
}

// parseClientIP приводит client_ip к каноническому виду; пустой остаётся пустым («IP
// неизвестен»), нераспознанный — не годится.
func parseClientIP(raw string) (string, bool) {
	ip := strings.TrimSpace(raw)
	if ip == "" {
		return "", true
	}
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return "", false
	}
	return addr.Unmap().String(), true
}

// ipLimitKey — адрес в ключе лимита по IP (запрос и проверка кода): IPv4 как есть, IPv6 — префикс /64. Абоненту
// обычно выдают целую /64, и полный адрес внутри неё меняется свободно: лимит по /128 обходился бы сменой адреса.
// IPv4-mapped IPv6 считается как IPv4. Нераспознанный адрес (parseClientIP его не пропускает) — как есть.
func ipLimitKey(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	addr = addr.Unmap()
	if addr.Is4() {
		return addr.String()
	}
	prefix, err := addr.Prefix(64)
	if err != nil {
		return addr.String()
	}
	return prefix.String()
}

// showsOtpCode — код возвращается в ответе (shown_code) только на стенде: при мок-провайдере —
// всем (SMS никуда не уходит, код человеку показывает web), при настоящем — засеянным людям,
// которым SMS не отправляется. В prod мок запрещён конфигом; проверка окружения здесь —
// вторая линия: даже пропущенный конфигом мок в prod код не отдаёт.
func (s *Service) showsOtpCode(route otpRoute) bool {
	return s.standEnv() && (s.cfg.OTPProvider == "mock" || route.seeded)
}

// otpLimits — пределы запроса кода и приставка ключей их счётчиков.
type otpLimits struct {
	prefix                            string
	cooldown                          time.Duration
	ipHourly, phoneHourly, phoneDaily int
	prefixDaily, globalDaily          int
}

// cooldownKey — счётчик паузы номера: его засчитывает enforceLimits и снимает revertOtp.
func (l otpLimits) cooldownKey(phone string) string { return l.prefix + "phone:" + phone + ":cooldown" }

// notWeaker — более строгое из настроенного и умолчаний, на своих счётчиках: лимиты стенда почти сняты, а настоящие SMS
// оплачивает владелец. Счётчики отдельные, чтобы входы засеянных людей их не расходовали.
func (l otpLimits) notWeaker() otpLimits {
	return otpLimits{
		prefix:      "otp:sms:",
		cooldown:    max(l.cooldown, phoneCooldown),
		ipHourly:    min(l.ipHourly, ipHourly),
		phoneHourly: min(l.phoneHourly, phoneHourly),
		phoneDaily:  min(l.phoneDaily, phoneDaily),
		prefixDaily: min(l.prefixDaily, defaultDailyPrefixLimit),
		globalDaily: min(l.globalDaily, defaultDailyGlobalLimit),
	}
}

// otpRoute — как обслужить запрос кода этого номера.
type otpRoute struct {
	limits otpLimits
	// seeded — засеянный человек стенда с настоящими SMS: код на экране, SMS не уходит.
	seeded bool
	// userRead — пользователя с этим номером уже искали; registered — нашли ли.
	userRead, registered bool
}

// routeOtp решает до лимитов, уйдёт ли на номер настоящая SMS. На стенде она уходит не всем: номера засеянных людей могут
// принадлежать посторонним. В prod засеянных нет, и база здесь не читается.
func (s *Service) routeOtp(ctx context.Context, phone string) (otpRoute, error) {
	route := otpRoute{limits: otpLimits{
		prefix:      "otp:",
		cooldown:    s.cfg.OTPPhoneCooldown,
		ipHourly:    s.cfg.OTPIPHourlyLimit,
		phoneHourly: s.cfg.OTPPhoneHourlyLimit,
		phoneDaily:  s.cfg.OTPPhoneDailyLimit,
		prefixDaily: s.cfg.OTPDailyPrefixLimit,
		globalDaily: s.cfg.OTPDailyGlobalLimit,
	}}
	if !s.standEnv() || s.cfg.OTPProvider == "mock" {
		return route, nil
	}
	user, err := store.New(s.pool).GetUserByPhone(ctx, phone)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return otpRoute{}, err
	}
	route.userRead, route.registered, route.seeded = true, err == nil, user.Seeded
	if !route.seeded {
		route.limits = route.limits.notWeaker()
	}
	return route, nil
}

// enforceLimits применяет лимиты в порядке otp.ts; потолки — последними, чтобы запросы,
// отклонённые лимитами номера и IP, их не расходовали.
func (s *Service) enforceLimits(ctx context.Context, phone, ip string, route otpRoute) error {
	limits := route.limits
	lim := limiter{now: s.now}
	check := func(key string, limit int, window time.Duration, reason string) error {
		allowed, err := lim.hit(ctx, s.pool, key, limit, window)
		if err != nil {
			s.log.ErrorContext(ctx, "otp: счётчик лимита", "err", err)
			return internalError()
		}
		if !allowed {
			return rpcError(connect.CodeResourceExhausted, reason, nil)
		}
		return nil
	}
	if ip != "" {
		if err := check(limits.prefix+"ip:"+ipLimitKey(ip), limits.ipHourly, hour, "otp_too_many_requests"); err != nil {
			return err
		}
	}
	if err := check(limits.cooldownKey(phone), 1, limits.cooldown, "otp_too_often"); err != nil {
		return err
	}
	if err := check(limits.prefix+"phone:"+phone, limits.phoneHourly, hour, "otp_too_many_requests"); err != nil {
		return err
	}
	if err := check(limits.prefix+"phone:"+phone+":day", limits.phoneDaily, day, "otp_too_many_today"); err != nil {
		return err
	}

	registered := route.registered
	if !route.userRead {
		_, err := store.New(s.pool).GetUserByPhone(ctx, phone)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			s.log.ErrorContext(ctx, "otp: поиск пользователя", "err", err)
			return internalError()
		}
		registered = err == nil
	}
	if registered {
		return nil // зарегистрированных потолки не касаются
	}
	if err := check(limits.prefix+"prefix:"+prefixOf(phone)+":day", limits.prefixDaily, day, "otp_global_limit"); err != nil {
		return err
	}
	allowed, err := lim.hit(ctx, s.pool, limits.prefix+"global:day", limits.globalDaily, day)
	if err != nil {
		s.log.ErrorContext(ctx, "otp: счётчик общего потолка", "err", err)
		return internalError()
	}
	if allowed {
		return nil
	}
	s.alertGlobalCeiling(ctx, lim, limits)
	return rpcError(connect.CodeResourceExhausted, "otp_global_limit", nil)
}

// alertGlobalCeiling — первое за сутки достижение общего потолка: предупреждение в лог и
// событие OtpGlobalLimitReached в outbox (уведомление операторам — после плана 6, notify).
// «Один раз в сутки» — тот же атомарный счётчик с лимитом 1, в одной транзакции с
// событием: из одновременных отказов оповещает ровно один, а сбой записи события не
// оставляет счётчик погашенным. Сбой оповещения отказ не меняет.
//
// Окно счётчика оповещения не выровнено с окном общего счётчика (у каждого ключа окно
// начинается с его первого попадания), как и в otp.ts: событие приходит раз в сутки от
// первого отказа, а не от начала окна потолка.
func (s *Service) alertGlobalCeiling(ctx context.Context, lim limiter, limits otpLimits) {
	limit := limits.globalDaily
	first := false
	err := dbx.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		ok, err := lim.hit(ctx, tx, limits.prefix+"global:day:alert", 1, day)
		if err != nil || !ok {
			return err
		}
		first = true
		_, err = outbox.Add(ctx, tx, ServiceID, globalLimitSubject, "senim.events.v1.OtpGlobalLimitReached", &eventsv1.OtpGlobalLimitReached{
			Limit: int64(limit),
			Date:  timestamppb.New(s.now().UTC().Truncate(day)),
		})
		return err
	})
	switch {
	case err != nil:
		s.log.ErrorContext(ctx, "otp: событие общего потолка не записано", "err", err)
	case first:
		s.log.WarnContext(ctx, "otp.global_limit_reached", "limit", limit)
	}
}

// prefixOf — первые 6 цифр номера («+77001234567» даёт «770012»): блок из ста тысяч соседних номеров.
func prefixOf(phone string) string { return phone[1:7] }

// newOtpCode — шесть цифр из crypto/rand.
func newOtpCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", fmt.Errorf("генерация кода: %w", err)
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// otpHash — HMAC-SHA256(ключ, "otp:v1:"+номер+":"+код). Ключа в базе нет: по дампу код не
// подобрать; номер в составе, чтобы хэш не переносился на другой номер.
func otpHash(key []byte, phone, code string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte("otp:v1:" + phone + ":" + code))
	return m.Sum(nil)
}
