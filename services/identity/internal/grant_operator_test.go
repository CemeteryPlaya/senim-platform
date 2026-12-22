package internal

import (
	"bytes"
	"context"
	"slices"
	"strings"
	"sync"
	"testing"

	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
)

// grantOperatorCmd запускает «identity grant-operator» с рабочей ролью базы теста.
func (h *harness) grantOperatorCmd(args ...string) (int, string) {
	h.t.Helper()
	vars := map[string]string{"APP_ENV": "dev", "IDENTITY_APP_DSN": pgEnv.AppDSN("identity")}
	src := func(k string) (string, bool) { v, ok := vars[k]; return v, ok }
	var logs bytes.Buffer
	code := Main(context.Background(), append([]string{"grant-operator"}, args...), src, &logs)
	return code, logs.String()
}

// Новый номер — пользователь с единственной ролью OPERATOR; событие RoleGranted и аудит от имени своей команды. Повтор —
// без изменений и без второго события. Телефона в логе нет. Второй фактор обязателен.
func TestGrantOperatorNewPhone(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	code, logs := h.grantOperatorCmd("--phone", phone)
	if code != 0 || !strings.Contains(logs, "роль оператора выдана") {
		t.Fatalf("grant-operator: код %d\n%s", code, logs)
	}
	if strings.Contains(logs, phone) {
		t.Fatal("телефон в логе")
	}
	u, err := h.q.GetUserByPhone(context.Background(), phone)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(u.Roles, []string{"OPERATOR"}) || u.DefaultRole != "OPERATOR" || u.Seeded || u.BlockedAt.Valid {
		t.Fatalf("пользователь: %+v", u)
	}
	if !strings.Contains(logs, u.ID.String()) {
		t.Fatalf("в логе нет user_id: %s", logs)
	}
	grants := h.grants(u.ID.String())
	if len(grants) != 1 || grants[0].GetRole() != identityv1.Role_ROLE_OPERATOR {
		t.Fatalf("RoleGranted: %v", grants)
	}
	audit := h.auditOf(u.ID.String(), "user.role_granted")
	if len(audit) != 1 || audit[0].GetActorKind() != "cli" || audit[0].GetActorId() != "identity.grant-operator" ||
		audit[0].GetAfterJson() != `{"role":"OPERATOR"}` || audit[0].GetBeforeJson() != "" {
		t.Fatalf("аудит: %v", audit)
	}

	if code, logs := h.grantOperatorCmd("--phone", phone); code != 0 || !strings.Contains(logs, "уже оператор, без изменений") {
		t.Fatalf("повтор: код %d\n%s", code, logs)
	}
	again, err := h.q.GetUserByPhone(context.Background(), phone)
	if err != nil || again.ID != u.ID || !again.UpdatedAt.Time.Equal(u.UpdatedAt.Time) {
		t.Fatalf("повтор изменил пользователя: %+v %v", again, err)
	}
	if len(h.grants(u.ID.String())) != 1 || len(h.auditOf(u.ID.String(), "user.role_granted")) != 1 {
		t.Fatal("повтор оставил второе событие")
	}

	if s := h.mustAuth(h.session(u)).GetSession(); !s.GetMfaRequired() || s.GetActiveRole() != identityv1.Role_ROLE_OPERATOR {
		t.Fatalf("сессия оператора: %v", s)
	}
}

// Один человек — одна роль сотрудника: администратору, замерщику, заказчику и мастеру команда отказывает без изменений. И
// наоборот: созданному ею оператору grant-admin не выдаёт администратора.
func TestGrantOperatorRefusesOtherRoles(t *testing.T) {
	h := newHarness(t, nil)
	for _, roles := range [][]string{{"ADMIN"}, {"CLIENT"}, {"EXECUTOR"}, {"CLIENT", "EXECUTOR"}, {"MEASURER"}} {
		u := h.user(roles, roles[0])
		code, logs := h.grantOperatorCmd("--phone", u.Phone)
		if code == 0 || !strings.Contains(logs, "grant-operator: у номера уже есть роли — оператор не совмещает роли") || strings.Contains(logs, u.Phone) {
			t.Fatalf("%v: код %d\n%s", roles, code, logs)
		}
		after, err := h.q.GetUserByID(context.Background(), u.ID)
		if err != nil || !slices.Equal(after.Roles, roles) || after.DefaultRole != roles[0] {
			t.Fatalf("%v: роли изменились: %+v %v", roles, after, err)
		}
		if len(h.grants(u.ID.String())) != 0 || len(h.auditOf(u.ID.String(), "user.role_granted")) != 0 {
			t.Fatalf("%v: событие при отказе", roles)
		}
	}

	phone := newPhone()
	if code, logs := h.grantOperatorCmd("--phone", phone); code != 0 {
		t.Fatalf("grant-operator: код %d\n%s", code, logs)
	}
	if code, logs := h.grantAdminCmd("--phone", phone); code == 0 || !strings.Contains(logs, "администратор не совмещает роли") {
		t.Fatalf("оператор стал администратором: код %d\n%s", code, logs)
	}
}

// Заблокированный пользователь — ошибка (и уже оператор): блокировку команда не снимает.
func TestGrantOperatorRefusesBlocked(t *testing.T) {
	h := newHarness(t, nil)
	for _, roles := range [][]string{{"OPERATOR"}, {"CLIENT"}} {
		u := h.user(roles, roles[0])
		h.block(u)
		code, logs := h.grantOperatorCmd("--phone", u.Phone)
		if code == 0 || !strings.Contains(logs, "grant-operator: пользователь заблокирован") || strings.Contains(logs, u.Phone) {
			t.Fatalf("%v: код %d\n%s", roles, code, logs)
		}
		after, err := h.q.GetUserByID(context.Background(), u.ID)
		if err != nil || !slices.Equal(after.Roles, roles) || !after.BlockedAt.Valid {
			t.Fatalf("%v: пользователь изменился: %+v %v", roles, after, err)
		}
		if len(h.grants(u.ID.String())) != 0 {
			t.Fatalf("%v: событие при отказе", roles)
		}
	}
}

// Параллельные запуски (grant-operator и grant-admin на один новый номер): один человек с одной ролью, одно событие и одна
// запись аудита; проигравшие — «без изменений» или ошибка.
func TestGrantOperatorParallel(t *testing.T) {
	h := newHarness(t, nil)
	phone := newPhone()
	const runs = 8
	outs := make([]string, runs)
	var wg sync.WaitGroup
	for i := range runs {
		wg.Go(func() {
			if i%2 == 0 {
				_, outs[i] = h.grantOperatorCmd("--phone", phone)
			} else {
				_, outs[i] = h.grantAdminCmd("--phone", phone)
			}
		})
	}
	wg.Wait()
	all := strings.Join(outs, "")
	if strings.Contains(all, "использование:") {
		t.Fatalf("команда не запущена\n%s", all)
	}
	if got := strings.Count(all, "роль оператора выдана") + strings.Count(all, "роль администратора выдана"); got != 1 {
		t.Fatalf("роль выдана %d раз\n%s", got, all)
	}
	u, err := h.q.GetUserByPhone(context.Background(), phone)
	if err != nil || len(u.Roles) != 1 {
		t.Fatalf("пользователь: %+v %v", u, err)
	}
	if grants, audit := h.grants(u.ID.String()), h.auditOf(u.ID.String(), "user.role_granted"); len(grants) != 1 || len(audit) != 1 {
		t.Fatalf("событий %d, записей аудита %d", len(grants), len(audit))
	}
}

// Без номера, с кривым номером или лишними аргументами — ошибка до базы; в тексте — своя команда.
func TestGrantOperatorArguments(t *testing.T) {
	h := newHarness(t, nil)
	for _, args := range [][]string{{}, {"--phone", "8700"}, {"--phone", newPhone(), "лишнее"}, {"--unknown"}} {
		if code, logs := h.grantOperatorCmd(args...); code != 1 || !strings.Contains(logs, "grant-operator: ") {
			t.Errorf("%v: код %d\n%s", args, code, logs)
		}
	}
}
