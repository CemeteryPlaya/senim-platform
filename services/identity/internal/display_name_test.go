package internal

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/pkg/dbx"
)

const auditDisplayName = "user.display_name_changed"

func (h *harness) setDisplayName(token, name, key string) (*identityv1.SetDisplayNameResponse, error) {
	h.t.Helper()
	return idc(h, "web", func(ctx context.Context, c identityv1connect.IdentityServiceClient) (*identityv1.SetDisplayNameResponse, error) {
		return c.SetDisplayName(ctx, &identityv1.SetDisplayNameRequest{SessionToken: token, DisplayName: name, IdempotencyKey: key})
	})
}

func (h *harness) mustSetDisplayName(token, name string) *identityv1.User {
	h.t.Helper()
	res, err := h.setDisplayName(token, name, h.key())
	if err != nil {
		h.t.Fatalf("SetDisplayName(%q): %v", name, err)
	}
	return res.GetUser()
}

// displayNameRow — users.display_name; NULL — пустая строка и ok=false.
func (h *harness) displayNameRow(userID uuid.UUID) (string, bool) {
	h.t.Helper()
	u, err := h.q.GetUserByID(context.Background(), userID)
	if err != nil {
		h.t.Fatal(err)
	}
	return u.DisplayName.String, u.DisplayName.Valid
}

// Имя пишется в users.display_name после trim и схлопывания пробелов; ответ — User с
// именем; аудит — без значения (только «было / стало задано»), от имени пользователя.
func TestSetDisplayName(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()

	got := h.mustSetDisplayName(token, "  Айгерим   Нурланова ")
	if got.GetId() != u.ID.String() || got.GetDisplayName() != "Айгерим Нурланова" {
		t.Fatalf("User = %v", got)
	}
	if name, ok := h.displayNameRow(u.ID); !ok || name != "Айгерим Нурланова" {
		t.Fatalf("строка: %q, %v", name, ok)
	}
	audit := h.auditOf(u.ID.String(), auditDisplayName)
	if len(audit) != 1 {
		t.Fatalf("аудит: %d событий, want 1", len(audit))
	}
	if a := audit[0]; a.GetBeforeJson() != `{"set":false}` || a.GetAfterJson() != `{"set":true}` ||
		a.GetActorId() != u.ID.String() || a.GetActorRole() != "CLIENT" {
		t.Fatalf("аудит: %v", a)
	}
	if strings.Contains(h.logs.String(), "Айгерим") {
		t.Fatalf("имя в логе:\n%s", h.logs.String())
	}

	// Мастер тоже может задать имя.
	_, master := h.executor()
	if got := h.mustSetDisplayName(master, "Ерлан"); got.GetDisplayName() != "Ерлан" {
		t.Fatalf("мастер: %v", got)
	}
}

// Повтор с тем же ключом — тот же ответ, без второй записи и второго события.
func TestSetDisplayNameIdempotent(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	key := h.key()
	first, err := h.setDisplayName(token, "Асель", key)
	if err != nil {
		t.Fatal(err)
	}
	again, err := h.setDisplayName(token, "Асель", key)
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(first, again) {
		t.Fatalf("повтор: %v, want %v", again, first)
	}
	if n := len(h.auditOf(u.ID.String(), auditDisplayName)); n != 1 {
		t.Fatalf("аудит: %d, want 1", n)
	}
}

// Тот же ключ с другим именем — idempotency_key_reused; имя не меняется.
func TestSetDisplayNameKeyReused(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	key := h.key()
	if _, err := h.setDisplayName(token, "Асель", key); err != nil {
		t.Fatal(err)
	}
	_, err := h.setDisplayName(token, "Динара", key)
	h.wantRefusal(err, connect.CodeInvalidArgument, "idempotency_key_reused")
	if name, _ := h.displayNameRow(u.ID); name != "Асель" {
		t.Fatalf("имя = %q", name)
	}
}

// Правило имени: 1–60 кодовых единиц UTF-16 после нормализации, хотя бы одна буква, без
// управляющих (Cc) и форматных (Cf) символов; иначе display_name_invalid и база не трогается. Пустой ключ —
// invalid_request.
func TestSetDisplayNameInvalid(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()

	// 58 букв + эмодзи (2 единицы UTF-16) = 60 — граница проходит.
	at60 := strings.Repeat("а", 58) + "😀"
	if jsLen(at60) != 60 {
		t.Fatalf("jsLen = %d", jsLen(at60))
	}
	if got := h.mustSetDisplayName(token, at60); got.GetDisplayName() != at60 {
		t.Fatalf("60: %v", got)
	}
	for _, ok := range []string{"Я", "Ян 2", "李", "O'Brien-Smith"} {
		if got := h.mustSetDisplayName(token, ok); got.GetDisplayName() != ok {
			t.Fatalf("%q: %v", ok, got)
		}
	}
	h.mustSetDisplayName(token, "Асель")

	for _, bad := range []string{
		"",
		"    ",
		strings.Repeat("а", 59) + "😀", // 61 по jsLen, 60 рун
		strings.Repeat("а", 61),
		"12345",
		"!!! ---",
		"😀😀",
		"Ас\x00ель",
		"Асель\u0007",
		"Ас\u007fель",
		"Асель\u0085",
		"Ас\u200bель", // нулевой ширины (Cf)
		"\u202eлесА",  // смена направления текста (Cf)
		"Асель\u2066", // изоляция направления (Cf)
	} {
		_, err := h.setDisplayName(token, bad, h.key())
		h.wantRefusal(err, connect.CodeInvalidArgument, "display_name_invalid")
	}
	if name, _ := h.displayNameRow(u.ID); name != "Асель" {
		t.Fatalf("после отказов имя = %q", name)
	}

	_, err := h.setDisplayName(token, "Асель", "")
	h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	_, err = h.setDisplayName(newToken(t), "Асель", h.key())
	h.wantRefusal(err, connect.CodeUnauthenticated, "session_invalid")
}

// Имя можно менять: новое значение и второе событие аудита.
func TestSetDisplayNameChange(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	h.mustSetDisplayName(token, "Асель")
	if got := h.mustSetDisplayName(token, "Динара"); got.GetDisplayName() != "Динара" {
		t.Fatalf("смена: %v", got)
	}
	if name, _ := h.displayNameRow(u.ID); name != "Динара" {
		t.Fatalf("имя = %q", name)
	}
	audit := h.auditOf(u.ID.String(), auditDisplayName)
	if len(audit) != 2 {
		t.Fatalf("аудит: %d, want 2", len(audit))
	}
	if a := audit[1]; a.GetBeforeJson() != `{"set":true}` || a.GetAfterJson() != `{"set":true}` {
		t.Fatalf("второе событие: %v", a)
	}
}

// То же имя (и то же после нормализации) с новым ключом — тот же User, без записи и аудита.
func TestSetDisplayNameSameNameNoAudit(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	h.mustSetDisplayName(token, "Асель")
	before, err := h.q.GetUserByID(context.Background(), u.ID)
	if err != nil {
		t.Fatal(err)
	}
	h.clock.advance(time.Minute)
	if got := h.mustSetDisplayName(token, "  Асель "); got.GetDisplayName() != "Асель" {
		t.Fatalf("повтор имени: %v", got)
	}
	after, err := h.q.GetUserByID(context.Background(), u.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !after.UpdatedAt.Time.Equal(before.UpdatedAt.Time) {
		t.Fatalf("строка переписана: updated_at %v → %v", before.UpdatedAt.Time, after.UpdatedAt.Time)
	}
	if n := len(h.auditOf(u.ID.String(), auditDisplayName)); n != 1 {
		t.Fatalf("аудит: %d, want 1", n)
	}
}

// Сотрудникам имя не задаётся: оператор — role_forbidden, база не трогается.
func TestSetDisplayNameStaffForbidden(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.operator()
	_, err := h.setDisplayName(token, "Оператор", h.key())
	h.wantRefusal(err, connect.CodePermissionDenied, "role_forbidden")
	if _, ok := h.displayNameRow(u.ID); ok {
		t.Fatal("имя оператора записано")
	}
	if n := len(h.auditOf(u.ID.String(), auditDisplayName)); n != 0 {
		t.Fatalf("аудит: %d", n)
	}
}

// Запись имени и событие аудита — одна транзакция: outbox отказывает в записи — имя не
// меняется и событий нет.
func TestSetDisplayNameOutboxSameTx(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	ctx := context.Background()
	owner, err := dbx.Connect(ctx, pgEnv.OwnerDSN("identity"), "identity-test-owner", 1)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(owner.Close)
	if _, err := owner.Exec(ctx, `ALTER TABLE outbox ADD CONSTRAINT t_fail CHECK (false) NOT VALID`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := owner.Exec(context.Background(), `ALTER TABLE outbox DROP CONSTRAINT IF EXISTS t_fail`); err != nil {
			t.Errorf("снять t_fail: %v", err)
		}
	})

	_, err = h.setDisplayName(token, "Асель", h.key())
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("err = %v, want internal", err)
	}
	if _, ok := h.displayNameRow(u.ID); ok {
		t.Fatal("имя записано без события")
	}
	if n := len(h.auditOf(u.ID.String(), auditDisplayName)); n != 0 {
		t.Fatalf("аудит: %d", n)
	}
}

// Authenticate возвращает имя в User.
func TestAuthenticateReturnsDisplayName(t *testing.T) {
	h := newHarness(t, nil)
	_, token := h.client()
	if got := h.mustAuth(token).GetUser().GetDisplayName(); got != "" {
		t.Fatalf("до имени: %q", got)
	}
	h.mustSetDisplayName(token, "Асель")
	if got := h.mustAuth(token).GetUser().GetDisplayName(); got != "Асель" {
		t.Fatalf("после имени: %q", got)
	}
}

// SeedUsers пишет display_name (нормализованным, по правилу имени); повтор без имени
// записанное имя не стирает; неверное имя — display_name_invalid; имя сотруднику —
// invalid_request.
func TestSeedUsersWritesDisplayName(t *testing.T) {
	h := newHarness(t, nil)
	su := seedUser(newPhone(), roleClient, roleClient)
	su.DisplayName = "  Асель  "
	res, err := h.seed(su)
	if err != nil {
		t.Fatalf("SeedUsers: %v", err)
	}
	if got := res.GetUsers()[0].GetDisplayName(); got != "Асель" {
		t.Fatalf("ответ сида: %q", got)
	}
	id := uuid.MustParse(res.GetUsers()[0].GetId())
	if name, ok := h.displayNameRow(id); !ok || name != "Асель" {
		t.Fatalf("строка: %q, %v", name, ok)
	}
	su.DisplayName = "Динара"
	if _, err := h.seed(su); err != nil {
		t.Fatal(err)
	}
	if name, _ := h.displayNameRow(id); name != "Динара" {
		t.Fatalf("пересев: %q", name)
	}
	su.DisplayName = ""
	if _, err := h.seed(su); err != nil {
		t.Fatal(err)
	}
	if name, _ := h.displayNameRow(id); name != "Динара" {
		t.Fatalf("пересев без имени: %q", name)
	}

	bad := seedUser(newPhone(), roleClient, roleClient)
	bad.DisplayName = "123"
	_, err = h.seed(bad)
	h.wantRefusal(err, connect.CodeInvalidArgument, "display_name_invalid")

	// Сотрудникам имя не задаётся (спека п. 4): сид оператора с именем — invalid_request.
	staff := seedUser(newPhone(), roleOperator, roleOperator)
	staff.DisplayName = "Оператор"
	_, err = h.seed(staff)
	h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	staff.DisplayName = ""
	if _, err := h.seed(staff); err != nil {
		t.Fatalf("сид оператора без имени: %v", err)
	}
}

func TestValidDisplayName(t *testing.T) {
	for _, c := range []struct {
		raw, want string
		ok        bool
	}{
		{"Асель", "Асель", true},
		{"  Асель \t Нурланова\n", "Асель Нурланова", true},
		{strings.Repeat("a", 60), strings.Repeat("a", 60), true},
		{strings.Repeat("a", 61), "", false},
		{strings.Repeat("a", 58) + "😀", strings.Repeat("a", 58) + "😀", true},
		{strings.Repeat("a", 59) + "😀", "", false},
		{"", "", false},
		{"42", "", false},
		{"Ас\x1bель", "", false},
		{"Ас\u200bель", "", false},
		{"\u202eлесА", "", false},
		{"Ас\u202aель", "", false},
		{"Ас\u2069ель", "", false},
	} {
		got, ok := displayName(c.raw)
		if ok != c.ok || (ok && got != c.want) {
			t.Errorf("displayName(%q) = %q, %v; want %q, %v", c.raw, got, ok, c.want, c.ok)
		}
	}
}
