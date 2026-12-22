package outbox_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/wrapperspb"

	eventsv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/events/v1"
	"github.com/CemeteryPlaya/senim-platform/internal/testdb"
	"github.com/CemeteryPlaya/senim-platform/internal/testnats"
	"github.com/CemeteryPlaya/senim-platform/pkg/dbx"
	"github.com/CemeteryPlaya/senim-platform/pkg/logging"
	"github.com/CemeteryPlaya/senim-platform/pkg/outbox"
)

// testMaxAge — срок хранения потоков в тестах.
const testMaxAge = 720 * time.Hour

const (
	service   = "deal"
	eventType = "google.protobuf.StringValue"
)

var (
	pgEnv   *testdb.Env
	natsEnv *testnats.Env
	srcSeq  atomic.Int32
)

func TestMain(m *testing.M) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	var err error
	if pgEnv, err = testdb.Start(ctx); err != nil {
		cancel()
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if natsEnv, err = testnats.Start(ctx); err != nil {
		cancel()
		pgEnv.Terminate()
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	cancel()
	code := m.Run()
	natsEnv.Terminate()
	pgEnv.Terminate()
	os.Exit(code)
}

type fixture struct {
	pool   *pgxpool.Pool
	owner  *pgx.Conn
	nc     *nats.Conn
	js     jetstream.JetStream
	source string
	stream jetstream.Stream
	// seen — все сообщения на субъектах источника, включая дубликаты, которые
	// поток отбросил: core-подписка видит каждую публикацию.
	seen atomic.Int32
}

// setup: схема outbox через dbx.Migrate (настоящие роли), пустая таблица, код
// работает от deal_app; отдельный поток SENIM_<source> на каждый тест.
func setup(t *testing.T) *fixture {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := dbx.Migrate(ctx, pgEnv.OwnerDSN(service), service, fstest.MapFS{}, outbox.Schema); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	owner, err := pgx.Connect(ctx, pgEnv.OwnerDSN(service))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = owner.Close(context.Background()) })
	if _, err := owner.Exec(ctx, `TRUNCATE outbox`); err != nil {
		t.Fatal(err)
	}
	pool, err := dbx.Connect(ctx, pgEnv.AppDSN(service), service, dbx.DefaultMaxConns)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	nc, js, err := natsEnv.Connect()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(nc.Close)
	f := &fixture{pool: pool, owner: owner, nc: nc, js: js, source: fmt.Sprintf("src%d", srcSeq.Add(1))}
	if f.stream, err = outbox.EnsureStream(ctx, js, f.source, testMaxAge); err != nil {
		t.Fatalf("EnsureStream: %v", err)
	}
	sub, err := nc.Subscribe("senim."+f.source+".>", func(*nats.Msg) { f.seen.Add(1) })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sub.Unsubscribe() })
	if err := nc.Flush(); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *fixture) subject() string { return "senim." + f.source + ".created" }

// addCommitted записывает n событий в одной транзакции.
func (f *fixture) addCommitted(t *testing.T, n int) []string {
	t.Helper()
	ctx := context.Background()
	var ids []string
	err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		for i := range n {
			id, err := outbox.Add(ctx, tx, f.source, f.subject(), eventType, wrapperspb.String(fmt.Sprintf("e%d", i)))
			if err != nil {
				return err
			}
			ids = append(ids, id)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Add: %v", err)
	}
	return ids
}

func (f *fixture) count(t *testing.T, where string) int {
	t.Helper()
	var n int
	if err := f.owner.QueryRow(context.Background(), `SELECT count(*) FROM outbox WHERE `+where).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func (f *fixture) streamMsgs(t *testing.T) uint64 {
	t.Helper()
	info, err := f.stream.Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return info.State.Msgs
}

// waitPublished ждёт, пока все записи outbox получат published_at.
func (f *fixture) waitPublished(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for f.count(t, "published_at IS NULL") > 0 {
		if time.Now().After(deadline) {
			t.Fatalf("не опубликовано за 30 с: осталось %d", f.count(t, "published_at IS NULL"))
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// waitSeen ждёт want публикаций и ещё немного — чтобы лишние успели прийти.
func (f *fixture) waitSeen(t *testing.T, want int32) int32 {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for f.seen.Load() < want && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(300 * time.Millisecond)
	return f.seen.Load()
}

// runRelay запускает релей в фоне; возвращает остановку, которая ждёт выхода Run.
func runRelay(t *testing.T, r *outbox.Relay) func() {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- r.Run(ctx) }()
	var once sync.Once
	stop := func() {
		once.Do(func() {
			cancel()
			select {
			case err := <-done:
				if err != nil {
					t.Errorf("Run: %v", err)
				}
			case <-time.After(10 * time.Second):
				t.Error("Run не остановился за 10 с")
			}
		})
	}
	t.Cleanup(stop)
	return stop
}

func TestAddIsPartOfTransaction(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	boom := errors.New("boom")
	err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		if _, err := outbox.Add(ctx, tx, f.source, f.subject(), eventType, wrapperspb.String("x")); err != nil {
			return err
		}
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
	if n := f.count(t, "true"); n != 0 {
		t.Fatalf("после отката в outbox %d записей", n)
	}
}

func TestAddEnvelope(t *testing.T) {
	f := setup(t)
	traceID := trace.TraceID{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}
	spanID := trace.SpanID{1, 2, 3, 4, 5, 6, 7, 8}
	ctx := trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{
		TraceID: traceID, SpanID: spanID, TraceFlags: trace.FlagsSampled,
	}))
	var id string
	before := time.Now().Add(-time.Second)
	err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		var err error
		id, err = outbox.Add(ctx, tx, f.source, f.subject(), eventType, wrapperspb.String("hello"))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	u, err := uuid.Parse(id)
	if err != nil || u.Version() != 7 {
		t.Fatalf("event_id %q: не UUIDv7 (%v)", id, err)
	}
	var subject string
	var raw []byte
	var published *time.Time
	if err := f.owner.QueryRow(ctx, `SELECT subject, envelope, published_at FROM outbox WHERE id = $1`, id).Scan(&subject, &raw, &published); err != nil {
		t.Fatal(err)
	}
	if subject != f.subject() || published != nil {
		t.Fatalf("subject=%q published_at=%v", subject, published)
	}
	env := &eventsv1.Envelope{}
	if err := proto.Unmarshal(raw, env); err != nil {
		t.Fatal(err)
	}
	if env.GetEventId() != id || env.GetType() != eventType || env.GetSource() != f.source {
		t.Fatalf("envelope = %v", env)
	}
	if at := env.GetOccurredAt().AsTime(); at.Before(before) || at.After(time.Now().Add(time.Second)) {
		t.Fatalf("occurred_at = %v", at)
	}
	want := "00-0102030405060708090a0b0c0d0e0f10-0102030405060708-01"
	if env.GetTraceParent() != want {
		t.Fatalf("trace_parent = %q, ожидался %q", env.GetTraceParent(), want)
	}
	payload := &wrapperspb.StringValue{}
	if err := proto.Unmarshal(env.GetPayload(), payload); err != nil || payload.GetValue() != "hello" {
		t.Fatalf("payload = %v (%v)", payload, err)
	}
}

func TestAddRejectsBadInput(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	var nilStr *wrapperspb.StringValue
	for _, tc := range []struct {
		subject, typ string
		payload      proto.Message
	}{
		{"identity.created", eventType, wrapperspb.String("x")},
		{"senim.created", eventType, wrapperspb.String("x")},
		{"senim.Identity.created", eventType, wrapperspb.String("x")},
		{"senim.identity.>", eventType, wrapperspb.String("x")},
		{"senim.identity.*", eventType, wrapperspb.String("x")},
		{"senim.identity.created", "", wrapperspb.String("x")},
		{"senim.identity.created", "google.protobuf.BytesValue", wrapperspb.String("x")},
		{"senim.identity.created", eventType, nil},
		{"senim.identity.created", eventType, nilStr},
	} {
		err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
			_, err := outbox.Add(ctx, tx, "identity", tc.subject, tc.typ, tc.payload)
			return err
		})
		if err == nil {
			t.Errorf("Add(%q, %q, %v) без ошибки", tc.subject, tc.typ, tc.payload)
		}
	}
	if n := f.count(t, "true"); n != 0 {
		t.Fatalf("в outbox %d записей после отказов", n)
	}
}

// Сообщение больше max_payload NATS (1 МБ) релей не опубликует никогда: отказ
// должен прийти в транзакцию вызывающего.
func TestAddRejectsOversizedEnvelope(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	add := func(size int) error {
		return dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
			_, err := outbox.Add(ctx, tx, f.source, f.subject(), "google.protobuf.BytesValue", wrapperspb.Bytes(make([]byte, size)))
			return err
		})
	}
	if err := add(1 << 20); err == nil {
		t.Fatal("envelope больше 1 МБ принят")
	}
	if n := f.count(t, "true"); n != 0 {
		t.Fatalf("в outbox %d записей после отказа", n)
	}
	if err := add(512 << 10); err != nil {
		t.Fatalf("envelope 512 КБ отклонён: %v", err)
	}
}

func TestStreamNaming(t *testing.T) {
	f := setup(t)
	info, err := f.stream.Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if info.Config.Name != "SENIM_"+upper(f.source) || outbox.StreamName(f.source) != info.Config.Name {
		t.Fatalf("имя потока %q", info.Config.Name)
	}
	if len(info.Config.Subjects) != 1 || info.Config.Subjects[0] != "senim."+f.source+".>" {
		t.Fatalf("субъекты %v", info.Config.Subjects)
	}
	if info.Config.Duplicates != 2*time.Hour {
		t.Fatalf("окно дедупликации %v", info.Config.Duplicates)
	}
}

func upper(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'a' && c <= 'z' {
			b[i] = c - 'a' + 'A'
		}
	}
	return string(b)
}

func TestRelayPublishesOnce(t *testing.T) {
	f := setup(t)
	ids := f.addCommitted(t, 2)
	stop := runRelay(t, outbox.NewRelay(f.pool, f.js, nil))
	f.waitPublished(t)
	if got := f.waitSeen(t, 2); got != 2 {
		t.Fatalf("публикаций %d, ожидалось 2", got)
	}
	stop()
	if n := f.streamMsgs(t); n != 2 {
		t.Fatalf("в потоке %d сообщений, ожидалось 2", n)
	}
	// Заголовок Nats-Msg-Id = event_id, тело — Envelope.
	for seq, id := range ids {
		m, err := f.stream.GetMsg(context.Background(), uint64(seq+1))
		if err != nil {
			t.Fatal(err)
		}
		if got := m.Header.Get(jetstream.MsgIDHeader); got != id {
			t.Errorf("сообщение %d: Nats-Msg-Id %q, ожидался %q", seq+1, got, id)
		}
		env := &eventsv1.Envelope{}
		if err := proto.Unmarshal(m.Data, env); err != nil || env.GetEventId() != id {
			t.Errorf("сообщение %d: envelope %v (%v)", seq+1, env, err)
		}
	}
}

func TestRelayCrashAfterPublish(t *testing.T) {
	f := setup(t)
	f.addCommitted(t, 2)
	// Первый релей публикует и «падает» до отметки published_at.
	crashing := outbox.NewRelay(f.pool, f.js, nil)
	outbox.CrashAfterPublish(crashing)
	if _, err := outbox.RunBatch(context.Background(), crashing); err == nil {
		t.Fatal("ожидалась ошибка имитации падения")
	}
	if n := f.count(t, "published_at IS NULL"); n != 2 {
		t.Fatalf("после падения не отмечено %d записей, ожидалось 2", n)
	}
	if n := f.streamMsgs(t); n != 2 {
		t.Fatalf("после падения в потоке %d сообщений", n)
	}
	// Перезапуск: те же события публикуются ещё раз, поток их отбрасывает.
	runRelay(t, outbox.NewRelay(f.pool, f.js, nil))
	f.waitPublished(t)
	if got := f.waitSeen(t, 4); got != 4 {
		t.Fatalf("публикаций %d, ожидалось 4 (2 до падения + 2 повтора)", got)
	}
	if n := f.streamMsgs(t); n != 2 {
		t.Fatalf("в потоке %d сообщений, ожидалось 2: повтор не отброшен", n)
	}
}

func TestTwoRelaysNoDuplicates(t *testing.T) {
	f := setup(t)
	const total = 500
	f.addCommitted(t, total)
	runRelay(t, outbox.NewRelay(f.pool, f.js, nil))
	runRelay(t, outbox.NewRelay(f.pool, f.js, nil))
	f.waitPublished(t)
	// Core-подписка видит и дубликаты, которые поток отбросил бы по Nats-Msg-Id:
	// ровно 500 публикаций — значит, релеи не делили записи.
	if got := f.waitSeen(t, total); got != total {
		t.Fatalf("публикаций %d, ожидалось %d", got, total)
	}
	if n := f.streamMsgs(t); n != total {
		t.Fatalf("в потоке %d сообщений, ожидалось %d", n, total)
	}
}

// Запись, которую нельзя опубликовать (нет потока), стоит в очереди первой, но не
// задерживает следующую: та публикуется, а «ядовитая» откладывается с учётом попытки.
func TestRelayPoisonRowDoesNotBlock(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	var bad string
	err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		var err error
		bad, err = outbox.Add(ctx, tx, "nostream"+f.source, "senim.nostream"+f.source+".created", eventType, wrapperspb.String("x"))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	good := f.addCommitted(t, 1)[0]
	if bad >= good {
		t.Fatalf("ядовитая запись %s должна идти раньше %s", bad, good)
	}

	r := outbox.NewRelay(f.pool, f.js, nil)
	if _, err := outbox.RunBatch(ctx, r); err != nil {
		t.Fatalf("батч: %v", err)
	}
	var published *time.Time
	if err := f.owner.QueryRow(ctx, `SELECT published_at FROM outbox WHERE id = $1`, good).Scan(&published); err != nil {
		t.Fatal(err)
	}
	if published == nil {
		t.Fatal("исправная запись не опубликована из-за ядовитой")
	}
	if n := f.streamMsgs(t); n != 1 {
		t.Fatalf("в потоке %d сообщений, ожидалось 1", n)
	}
	check := func(wantAttempts int) {
		t.Helper()
		var attempts int
		var lastErr *string
		var due bool
		if err := f.owner.QueryRow(ctx, `SELECT attempts, last_error, published_at IS NULL AND next_attempt_at > now()
			FROM outbox WHERE id = $1`, bad).Scan(&attempts, &lastErr, &due); err != nil {
			t.Fatal(err)
		}
		if attempts != wantAttempts || lastErr == nil || *lastErr == "" || !due {
			t.Fatalf("ядовитая запись: attempts=%d last_error=%v отложена=%v", attempts, lastErr, due)
		}
	}
	check(1)
	// Сразу после ошибки запись отложена: следующий батч её не трогает.
	if _, err := outbox.RunBatch(ctx, r); err != nil {
		t.Fatalf("второй батч: %v", err)
	}
	check(1)
}

// Если недоступен сам NATS, батч откатывается целиком и попытки не тратятся.
func TestRelayOutageDoesNotBurnAttempts(t *testing.T) {
	f := setup(t)
	f.addCommitted(t, 2)
	nc, js, err := natsEnv.Connect()
	if err != nil {
		t.Fatal(err)
	}
	nc.Close()
	if _, err := outbox.RunBatch(context.Background(), outbox.NewRelay(f.pool, js, nil)); err == nil {
		t.Fatal("ожидалась ошибка при закрытом соединении")
	}
	if n := f.count(t, "published_at IS NULL AND attempts = 0 AND last_error IS NULL AND next_attempt_at <= now()"); n != 2 {
		t.Fatalf("после сбоя связи нетронутых записей %d, ожидалось 2", n)
	}
}

// Отставание outbox видно в метриках: число неопубликованных и возраст самой старой.
func TestBacklogMetrics(t *testing.T) {
	f := setup(t)
	reader := sdkmetric.NewManualReader()
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	t.Cleanup(func() { _ = mp.Shutdown(context.Background()) })
	unregister, err := outbox.ObserveBacklog(f.pool, mp.Meter("test"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = unregister() })

	collect := func() (pending int64, age float64) {
		t.Helper()
		var rm metricdata.ResourceMetrics
		if err := reader.Collect(context.Background(), &rm); err != nil {
			t.Fatal(err)
		}
		for _, sm := range rm.ScopeMetrics {
			for _, m := range sm.Metrics {
				switch d := m.Data.(type) {
				case metricdata.Gauge[int64]:
					if m.Name == outbox.MetricPending {
						pending = d.DataPoints[0].Value
					}
				case metricdata.Gauge[float64]:
					if m.Name == outbox.MetricOldestAge {
						age = d.DataPoints[0].Value
					}
				}
			}
		}
		return pending, age
	}
	if p, a := collect(); p != 0 || a != 0 {
		t.Fatalf("пустой outbox: pending=%d age=%v", p, a)
	}
	f.addCommitted(t, 3)
	if _, err := f.owner.Exec(context.Background(), `UPDATE outbox SET created_at = now() - interval '90 seconds' WHERE id = (SELECT id FROM outbox ORDER BY id LIMIT 1)`); err != nil {
		t.Fatal(err)
	}
	if p, a := collect(); p != 3 || a < 89 || a > 120 {
		t.Fatalf("три неопубликованных, старейшей 90 с: pending=%d age=%v", p, a)
	}
	if _, err := outbox.RunBatch(context.Background(), outbox.NewRelay(f.pool, f.js, nil)); err != nil {
		t.Fatal(err)
	}
	if p, a := collect(); p != 0 || a != 0 {
		t.Fatalf("после публикации: pending=%d age=%v", p, a)
	}
}

// Сбой NATS пишется в лог один раз, восстановление — одной записью; не раз в секунду.
func TestRelayLogsStateChangesOnly(t *testing.T) {
	f := setup(t)
	f.addCommitted(t, 1)
	nc, js, err := natsEnv.Connect()
	if err != nil {
		t.Fatal(err)
	}
	var logs syncBuf
	log := logging.New(&logs, "test", slog.LevelInfo)
	nc.Close() // релей видит закрытое соединение: каждый батч — ошибка
	stop := runRelay(t, outbox.NewRelay(f.pool, js, log))
	time.Sleep(3500 * time.Millisecond) // ≥ 3 попытки с паузой 1 с
	stop()
	if n := strings.Count(logs.String(), "outbox: батч не опубликован"); n != 1 {
		t.Fatalf("ошибок батча в логе %d, want 1 (только смена состояния):\n%s", n, logs.String())
	}

	// Тот же релей на живом соединении: восстановление — одной записью Info.
	logs.Reset()
	r := outbox.NewRelay(f.pool, f.js, log)
	outbox.SetFailing(r)
	stop = runRelay(t, r)
	f.waitPublished(t)
	stop()
	if n := strings.Count(logs.String(), "outbox: публикация восстановлена"); n != 1 {
		t.Fatalf("записей о восстановлении %d, want 1:\n%s", n, logs.String())
	}
}

type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func (s *syncBuf) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.b.Reset()
}

// Публикации, которые висят до тайм-аута (нет подтверждения — как при нарушении прав NATS),
// стоят в очереди первыми. Батч не должен упираться в свой срок и откатываться целиком:
// он берёт столько записей, сколько успевает, и фиксирует их неудачи с отсрочкой, а
// исправная запись за ними публикуется за ограниченное число батчей.
func TestRelayTimeoutsAtHeadDoNotStall(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	// Подписчик без ответа: у публикации JetStream есть получатель, но подтверждения нет.
	hang := "senim.hang" + f.source
	sub, err := f.nc.SubscribeSync(hang + ".>")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sub.Unsubscribe() })
	if err := f.nc.Flush(); err != nil {
		t.Fatal(err)
	}
	const stuck = 6
	var bad []string
	for range stuck {
		if err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
			id, err := outbox.Add(ctx, tx, "hang"+f.source, hang+".created", eventType, wrapperspb.String("x"))
			bad = append(bad, id)
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	good := f.addCommitted(t, 1)[0]

	// Масштаб времени теста: батч 1 с, публикация 200 мс, запас на учёт 200 мс —
	// за батч успевают 3 зависшие записи (в боевых значениях — 20 с / 5 с / 2 с).
	r := outbox.NewRelay(f.pool, f.js, nil)
	outbox.SetTimeouts(r, time.Second, 200*time.Millisecond, 200*time.Millisecond)
	published := func() bool {
		var ok bool
		if err := f.owner.QueryRow(ctx, `SELECT published_at IS NOT NULL FROM outbox WHERE id = $1`, good).Scan(&ok); err != nil {
			t.Fatal(err)
		}
		return ok
	}
	batches := 0
	for ; batches < 4 && !published(); batches++ {
		if _, err := outbox.RunBatch(ctx, r); err != nil {
			t.Fatalf("батч %d: %v (зависшие публикации не должны откатывать батч)", batches+1, err)
		}
	}
	if !published() {
		t.Fatalf("исправная запись не опубликована за %d батчей", batches)
	}
	if n := f.count(t, fmt.Sprintf("id IN ('%s') AND attempts >= 1 AND last_error IS NOT NULL AND next_attempt_at > created_at", strings.Join(bad, "','"))); n != stuck {
		t.Fatalf("зависших записей с учтённой попыткой и отсрочкой %d из %d", n, stuck)
	}
	t.Logf("исправная запись опубликована за %d батчей", batches)
}

// Источник субъекта должен совпадать с сервисом, который пишет событие.
func TestAddRejectsForeignSource(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	err := dbx.InTx(ctx, f.pool, func(tx pgx.Tx) error {
		_, err := outbox.Add(ctx, tx, f.source, "senim.deal.offer_concluded", eventType, wrapperspb.String("x"))
		return err
	})
	if err == nil || !strings.Contains(err.Error(), "источник") {
		t.Fatalf("чужой источник в субъекте: %v", err)
	}
	if n := f.count(t, "true"); n != 0 {
		t.Fatalf("записей outbox %d", n)
	}
}

// Срок хранения попадает в поток; повторный вызов на существующем потоке без срока
// обновляет его, не трогая остальных настроек.
func TestEnsureStreamSetsMaxAge(t *testing.T) {
	_, js, err := natsEnv.Connect()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	source := fmt.Sprintf("age%d", srcSeq.Add(1))
	// Поток, как на живом стенде: без MaxAge.
	if _, err := js.CreateStream(ctx, jetstream.StreamConfig{
		Name:       outbox.StreamName(source),
		Subjects:   []string{"senim." + source + ".>"},
		Storage:    jetstream.FileStorage,
		Duplicates: outbox.DuplicateWindow,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := js.Publish(ctx, "senim."+source+".created", []byte("x")); err != nil {
		t.Fatal(err)
	}
	s, err := outbox.EnsureStream(ctx, js, source, testMaxAge)
	if err != nil {
		t.Fatalf("EnsureStream: %v", err)
	}
	info, err := s.Info(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if info.Config.MaxAge != testMaxAge {
		t.Errorf("MaxAge = %s, want %s", info.Config.MaxAge, testMaxAge)
	}
	if info.Config.Duplicates != outbox.DuplicateWindow || info.Config.Storage != jetstream.FileStorage {
		t.Errorf("прочие настройки изменились: %+v", info.Config)
	}
	if info.State.Msgs != 1 {
		t.Errorf("сообщений %d, want 1: обновление не должно стирать данные", info.State.Msgs)
	}
}

func TestEnsureStreamRejectsZeroMaxAge(t *testing.T) {
	for _, d := range []time.Duration{0, -time.Hour} {
		if _, err := outbox.EnsureStream(context.Background(), nil, "deal", d); err == nil {
			t.Errorf("maxAge %s принят", d)
		}
	}
}
