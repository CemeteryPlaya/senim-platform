package internal

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	eventsv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/events/v1"
	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

func (h *harness) reveal(actorToken string, userIDs []string, purpose identityv1.RevealPurpose, ref string) (*identityv1.RevealPartyDetailsResponse, error) {
	h.t.Helper()
	return idc(h, "web", func(ctx context.Context, c identityv1connect.IdentityServiceClient) (*identityv1.RevealPartyDetailsResponse, error) {
		return c.RevealPartyDetails(ctx, &identityv1.RevealPartyDetailsRequest{ActorSessionToken: actorToken, UserIds: userIDs, Purpose: purpose, ReferenceId: ref})
	})
}

// revealMeta — after_json события pii.revealed.
type revealMeta struct {
	Purpose     string   `json:"purpose"`
	ReferenceID string   `json:"reference_id"`
	Fields      []string `json:"fields"`
	Found       bool     `json:"found"`
}

func revealedOf(t *testing.T, h *harness, userID, ref string) []revealMeta {
	t.Helper()
	var out []revealMeta
	for _, e := range h.auditOf(userID, "pii.revealed") {
		var m revealMeta
		if err := json.Unmarshal([]byte(e.GetAfterJson()), &m); err != nil {
			t.Fatalf("after_json: %v", err)
		}
		if m.ReferenceID == ref {
			out = append(out, m)
		}
	}
	return out
}

func TestRevealWritesAuditPerSubject(t *testing.T) {
	h := newHarness(t, nil)
	// Мастер-ТОО со счётом и заказчик с ИИН.
	master, masterToken, bin, director := h.tooParty()
	const iban = "KZ86125KZT5004100100"
	if _, err := h.setPayoutIban(masterToken, iban, h.key()); err != nil {
		t.Fatal(err)
	}
	client, clientToken := h.client()
	clientIIN := freshIIN(t)
	h.mustRecordPerson(clientToken, testFullName, clientIIN)
	unknown := uuid.New()
	ref := "deal-" + uuid.NewString()

	res, err := h.reveal(clientToken, []string{master.ID.String(), client.ID.String(), unknown.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, ref)
	if err != nil {
		t.Fatalf("RevealPartyDetails: %v", err)
	}
	if len(res.GetParties()) != 2 {
		t.Fatalf("реквизитов %d, want 2 (неизвестный пропускается)", len(res.GetParties()))
	}
	byID := map[string]*identityv1.PartyDetails{}
	for _, p := range res.GetParties() {
		byID[p.GetUserId()] = p
	}
	m := byID[master.ID.String()]
	if m.GetLegalForm() != formTOO || m.GetBinIin() != bin || m.GetSignerIin() != director || m.GetSignerFullName() != directorName ||
		m.GetPayoutIban() != iban || m.GetLegalName() != "ТОО «Дала Мебель»" || m.GetIin() != "" {
		t.Fatalf("мастер: %v", m)
	}
	c := byID[client.ID.String()]
	if c.GetIin() != clientIIN || c.GetFullName() != testFullName || c.GetLegalForm() != identityv1.LegalForm_LEGAL_FORM_UNSPECIFIED || c.GetBinIin() != "" {
		t.Fatalf("заказчик: %v", c)
	}

	// По событию pii.revealed на каждого субъекта: действующее лицо — пользователь сессии,
	// цель и ссылка — в after_json, значений нет.
	for _, id := range []uuid.UUID{master.ID, client.ID, unknown} {
		events := h.auditOf(id.String(), "pii.revealed")
		var mine []*eventsv1.AuditEvent
		for _, e := range events {
			if strings.Contains(e.GetAfterJson(), ref) {
				mine = append(mine, e)
			}
		}
		if len(mine) != 1 {
			t.Fatalf("%s: событий pii.revealed %d, want 1", id, len(mine))
		}
		e := mine[0]
		if e.GetActorKind() != "user" || e.GetActorId() != client.ID.String() || e.GetActorRole() != "CLIENT" || e.GetEntityType() != "user" {
			t.Fatalf("действующее лицо: %v", e)
		}
		noValues(t, e, bin, director, iban, clientIIN, bin[8:], clientIIN[8:], "Сапаров", "Тулегенов")
	}
	if got := revealedOf(t, h, master.ID.String(), ref); len(got) != 1 || got[0].Purpose != "CONTRACT" || !got[0].Found ||
		!slices.Equal(got[0].Fields, []string{"legal_name", "bin_iin", "signer_full_name", "signer_iin", "payout_iban"}) {
		t.Fatalf("мастер: %+v", got)
	}
	if got := revealedOf(t, h, client.ID.String(), ref); len(got) != 1 || !got[0].Found || !slices.Equal(got[0].Fields, []string{"full_name", "iin"}) {
		t.Fatalf("заказчик: %+v", got)
	}
	if got := revealedOf(t, h, unknown.String(), ref); len(got) != 1 || got[0].Found || len(got[0].Fields) != 0 {
		t.Fatalf("неизвестный: %+v", got)
	}

	// Без сессии действующего лица (фоновая выплата) — действующее лицо — сервис web.
	ref2 := "payout-" + uuid.NewString()
	res, err = h.reveal("", []string{master.ID.String(), master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_PAYOUT, ref2)
	if err != nil || len(res.GetParties()) != 1 || res.GetParties()[0].GetPayoutIban() != iban {
		t.Fatalf("выплата: %v, %v", res, err)
	}
	var svc []*eventsv1.AuditEvent
	for _, e := range h.auditOf(master.ID.String(), "pii.revealed") {
		if strings.Contains(e.GetAfterJson(), ref2) {
			svc = append(svc, e)
		}
	}
	if len(svc) != 1 || svc[0].GetActorKind() != "service" || svc[0].GetActorId() != "web" || !strings.Contains(svc[0].GetAfterJson(), `"PAYOUT"`) {
		t.Fatalf("сервис: %v", svc)
	}

	// Оператор — только с пройденным вторым фактором (в обход экранов web — тоже).
	_, opToken := h.operator()
	_, err = h.reveal(opToken, []string{master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, "deal-op")
	h.wantRefusal(err, connect.CodePermissionDenied, "mfa_required")
	h.markMfa(opToken)
	if _, err := h.reveal(opToken, []string{master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, "deal-op"); err != nil {
		t.Fatalf("оператор со вторым фактором: %v", err)
	}
	if got := revealedOf(t, h, master.ID.String(), "deal-op"); len(got) != 1 {
		t.Fatalf("аудит оператора: %+v", got)
	}

	// Администратору второй фактор нужен так же: без него — отказ, без раскрытия.
	_, adminToken := h.admin()
	_, err = h.reveal(adminToken, []string{master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, "deal-admin")
	h.wantRefusal(err, connect.CodePermissionDenied, "mfa_required")
	if got := revealedOf(t, h, master.ID.String(), "deal-admin"); len(got) != 0 {
		t.Fatalf("раскрытие администратору без второго фактора: %+v", got)
	}

	// Недействующая сессия действующего лица — отказ, без раскрытия и аудита.
	ref3 := "deal-" + uuid.NewString()
	_, err = h.reveal(newToken(t), []string{master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, ref3)
	h.wantRefusal(err, connect.CodeUnauthenticated, "session_invalid")
	if got := revealedOf(t, h, master.ID.String(), ref3); len(got) != 0 {
		t.Fatalf("аудит при отказе: %+v", got)
	}
	if strings.Contains(h.logs.String(), bin) || strings.Contains(h.logs.String(), iban) || strings.Contains(h.logs.String(), clientIIN) {
		t.Fatal("открытые значения в логе")
	}
}

func TestRevealUnknownPurpose(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _ := h.tooParty()
	ids := []string{master.ID.String()}
	for _, p := range []identityv1.RevealPurpose{identityv1.RevealPurpose_REVEAL_PURPOSE_UNSPECIFIED, 99} {
		_, err := h.reveal("", ids, p, "deal-1")
		h.wantRefusal(err, connect.CodeInvalidArgument, "reveal_purpose_invalid")
	}
	// reference_id и список пользователей обязательны; id — UUID.
	for _, c := range []struct {
		ids []string
		ref string
	}{
		{ids, ""},
		{ids, strings.Repeat("r", 129)},
		{nil, "deal-1"},
		{[]string{"not-a-uuid"}, "deal-1"},
	} {
		_, err := h.reveal("", c.ids, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, c.ref)
		h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	}
	if n := len(h.auditOf(master.ID.String(), "pii.revealed")); n != 0 {
		t.Fatalf("аудит при отказе: %d", n)
	}
}

const registry = identityv1.RevealPurpose_REVEAL_PURPOSE_SUBMERCHANT_REGISTRY

// registryMaster — мастер-ТОО со счётом для выплаты и e-mail: подтверждённым (verified) или
// только сохранённым в контактах. Возвращает пользователя, БИН, ИИН директора, IBAN и e-mail.
func (h *harness) registryMaster(verified bool) (store.User, string, string, string, string) {
	h.t.Helper()
	u, token, bin, director := h.tooParty()
	const iban = "KZ86125KZT5004100100"
	if _, err := h.setPayoutIban(token, iban, h.key()); err != nil {
		h.t.Fatal(err)
	}
	email := "master-" + uuid.NewString()[:8] + "@example.kz"
	if verified {
		h.mustVerifyEmail(token, h.mustRequestEmail(token, email))
	} else if _, err := h.q.UpsertContacts(context.Background(), store.UpsertContactsParams{
		UserID: u.ID, Email: pgtype.Text{String: email, Valid: true}, Now: ts(h.clock.now()),
	}); err != nil {
		h.t.Fatal(err)
	}
	return u, bin, director, iban, email
}

// Оператор с пройденным вторым фактором получает для реестра реквизиты, телефон и
// подтверждённый e-mail; в аудите — цель SUBMERCHANT_REGISTRY и имена полей, без значений.
func TestRevealRegistryOperatorWithMfa(t *testing.T) {
	h := newHarness(t, nil)
	master, bin, director, iban, email := h.registryMaster(true)
	op, opToken := h.mfaOperator()
	ref := "registry:" + uuid.NewString()

	res, err := h.reveal(opToken, []string{master.ID.String()}, registry, ref)
	if err != nil {
		t.Fatalf("RevealPartyDetails: %v", err)
	}
	if len(res.GetParties()) != 1 {
		t.Fatalf("реквизитов %d, want 1", len(res.GetParties()))
	}
	d := res.GetParties()[0]
	if d.GetBinIin() != bin || d.GetSignerIin() != director || d.GetPayoutIban() != iban || d.GetPhone() != master.Phone || d.GetEmail() != email {
		t.Fatalf("реквизиты: %v", d)
	}
	got := revealedOf(t, h, master.ID.String(), ref)
	if len(got) != 1 || got[0].Purpose != "SUBMERCHANT_REGISTRY" || !got[0].Found ||
		!slices.Equal(got[0].Fields, []string{"legal_name", "bin_iin", "signer_full_name", "signer_iin", "payout_iban", "phone", "email"}) {
		t.Fatalf("аудит: %+v", got)
	}
	for _, e := range h.auditOf(master.ID.String(), "pii.revealed") {
		if e.GetActorKind() != "user" || e.GetActorId() != op.ID.String() || e.GetActorRole() != "OPERATOR" {
			t.Fatalf("действующее лицо: %v", e)
		}
		noValues(t, e, bin, director, iban, master.Phone, email)
	}
	logs := h.logs.String()
	for _, v := range []string{bin, director, iban, master.Phone, email} {
		if strings.Contains(logs, v) {
			t.Fatalf("открытое значение %q в логе", v)
		}
	}
}

// Неподтверждённый e-mail в реестр не раскрывается.
func TestRevealRegistryUnverifiedEmailEmpty(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _, _ := h.registryMaster(false)
	_, opToken := h.mfaOperator()
	ref := "registry:" + uuid.NewString()

	res, err := h.reveal(opToken, []string{master.ID.String()}, registry, ref)
	if err != nil || len(res.GetParties()) != 1 {
		t.Fatalf("RevealPartyDetails: %v, %v", res, err)
	}
	if d := res.GetParties()[0]; d.GetEmail() != "" || d.GetPhone() != master.Phone {
		t.Fatalf("e-mail не подтверждён: %v", d)
	}
	if got := revealedOf(t, h, master.ID.String(), ref); len(got) != 1 || slices.Contains(got[0].Fields, "email") || !slices.Contains(got[0].Fields, "phone") {
		t.Fatalf("аудит: %+v", got)
	}
}

// Без сессии действующего лица (вызов от имени сервиса) реестр не раскрывается.
func TestRevealRegistryRequiresActor(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _, _ := h.registryMaster(true)
	ref := "registry:" + uuid.NewString()

	_, err := h.reveal("", []string{master.ID.String()}, registry, ref)
	h.wantRefusal(err, connect.CodePermissionDenied, "reveal_actor_required")
	if n := len(h.auditOf(master.ID.String(), "pii.revealed")); n != 0 {
		t.Fatalf("аудит при отказе: %d", n)
	}
}

// Оператор без второго фактора в сессии — mfa_required, без раскрытия.
func TestRevealRegistryOperatorWithoutMfa(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _, _ := h.registryMaster(true)
	_, opToken := h.operator()

	_, err := h.reveal(opToken, []string{master.ID.String()}, registry, "registry:"+uuid.NewString())
	h.wantRefusal(err, connect.CodePermissionDenied, "mfa_required")
	if n := len(h.auditOf(master.ID.String(), "pii.revealed")); n != 0 {
		t.Fatalf("аудит при отказе: %d", n)
	}
}

// Мастер (в том числе сам о себе) и покупатель реестр не раскрывают — role_forbidden.
func TestRevealRegistryRejectsNonStaff(t *testing.T) {
	h := newHarness(t, nil)
	master, masterToken, _, _ := h.tooParty()
	_, clientToken := h.client()
	for _, token := range []string{masterToken, clientToken} {
		_, err := h.reveal(token, []string{master.ID.String()}, registry, "registry:"+uuid.NewString())
		h.wantRefusal(err, connect.CodePermissionDenied, "role_forbidden")
	}
	if n := len(h.auditOf(master.ID.String(), "pii.revealed")); n != 0 {
		t.Fatalf("аудит при отказе: %d", n)
	}
}

// Администратор с пройденным вторым фактором реестр раскрывает; без него — mfa_required.
func TestRevealRegistryAdmin(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _, email := h.registryMaster(true)
	admin, adminToken := h.admin()

	_, err := h.reveal(adminToken, []string{master.ID.String()}, registry, "registry:"+uuid.NewString())
	h.wantRefusal(err, connect.CodePermissionDenied, "mfa_required")

	h.markMfa(adminToken)
	ref := "registry:" + uuid.NewString()
	res, err := h.reveal(adminToken, []string{master.ID.String()}, registry, ref)
	if err != nil || len(res.GetParties()) != 1 || res.GetParties()[0].GetEmail() != email || res.GetParties()[0].GetPhone() != master.Phone {
		t.Fatalf("администратор: %v, %v", res, err)
	}
	events := h.auditOf(master.ID.String(), "pii.revealed")
	if len(events) != 1 || events[0].GetActorId() != admin.ID.String() || events[0].GetActorRole() != "ADMIN" {
		t.Fatalf("аудит: %v", events)
	}
}

const operatorCheck = identityv1.RevealPurpose_REVEAL_PURPOSE_OPERATOR_CHECK

// Сверка данных оператором (ADR-021): открытые номера одного пользователя, без счёта, телефона и
// e-mail; в аудите — кто смотрел и какие поля, без значений.
func TestRevealOperatorCheck(t *testing.T) {
	h := newHarness(t, nil)
	master, bin, director, iban, email := h.registryMaster(true)
	client, clientToken := h.client()
	iin := freshIIN(t)
	h.mustRecordPerson(clientToken, testFullName, iin)
	op, opToken := h.mfaOperator()
	ref := "check:" + uuid.NewString()

	res, err := h.reveal(opToken, []string{master.ID.String()}, operatorCheck, ref)
	if err != nil || len(res.GetParties()) != 1 {
		t.Fatalf("RevealPartyDetails: %v, %v", res, err)
	}
	if d := res.GetParties()[0]; d.GetBinIin() != bin || d.GetSignerIin() != director || d.GetPayoutIban() != "" || d.GetPhone() != "" || d.GetEmail() != "" {
		t.Fatalf("мастер: %v", d)
	}
	if got := revealedOf(t, h, master.ID.String(), ref); len(got) != 1 || got[0].Purpose != "OPERATOR_CHECK" ||
		!slices.Equal(got[0].Fields, []string{"legal_name", "bin_iin", "signer_full_name", "signer_iin"}) {
		t.Fatalf("аудит: %+v", got)
	}
	for _, e := range h.auditOf(master.ID.String(), "pii.revealed") {
		if e.GetActorId() != op.ID.String() || e.GetActorRole() != "OPERATOR" {
			t.Fatalf("действующее лицо: %v", e)
		}
		noValues(t, e, bin, director, iban, email)
	}
	res, err = h.reveal(opToken, []string{client.ID.String()}, operatorCheck, ref)
	if err != nil || len(res.GetParties()) != 1 || res.GetParties()[0].GetIin() != iin || res.GetParties()[0].GetFullName() != testFullName {
		t.Fatalf("покупатель: %v, %v", res, err)
	}
	if logs := h.logs.String(); strings.Contains(logs, iin) || strings.Contains(logs, bin) || strings.Contains(logs, director) {
		t.Fatal("открытые значения в логе")
	}
}

// Сверка — только оператору со вторым фактором и по одному пользователю: сервис без сессии,
// оператор без второго фактора, администратор, покупатель и сам мастер — отказ без раскрытия.
func TestRevealOperatorCheckRefusals(t *testing.T) {
	h := newHarness(t, nil)
	master, masterToken, _, _ := h.tooParty()
	other, clientToken := h.client()
	_, noMfa := h.operator()
	_, adminToken := h.admin()
	h.markMfa(adminToken)
	_, opToken := h.mfaOperator()
	one, two := []string{master.ID.String()}, []string{master.ID.String(), other.ID.String()}
	for _, c := range []struct {
		name, token string
		ids         []string
		code        connect.Code
		reason      string
	}{
		{"сервис", "", one, connect.CodePermissionDenied, "reveal_actor_required"},
		{"без второго фактора", noMfa, one, connect.CodePermissionDenied, "mfa_required"},
		{"администратор", adminToken, one, connect.CodePermissionDenied, "role_forbidden"},
		{"покупатель", clientToken, one, connect.CodePermissionDenied, "role_forbidden"},
		{"сам мастер", masterToken, one, connect.CodePermissionDenied, "role_forbidden"},
		{"двое сразу", opToken, two, connect.CodeInvalidArgument, "invalid_request"},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, err := h.reveal(c.token, c.ids, operatorCheck, "check:"+uuid.NewString())
			if code, reason := refusal(t, err); code != c.code || reason != c.reason {
				t.Fatalf("%v/%q, want %v/%q", code, reason, c.code, c.reason)
			}
		})
	}
	if n := len(h.auditOf(master.ID.String(), "pii.revealed")); n != 0 {
		t.Fatalf("аудит при отказе: %d", n)
	}
}

// Для договора телефон и e-mail не раскрываются, даже при подтверждённом адресе.
func TestRevealContractHasNoContacts(t *testing.T) {
	h := newHarness(t, nil)
	master, _, _, _, _ := h.registryMaster(true)
	_, opToken := h.mfaOperator()
	ref := "deal-" + uuid.NewString()

	for _, token := range []string{opToken, ""} {
		res, err := h.reveal(token, []string{master.ID.String()}, identityv1.RevealPurpose_REVEAL_PURPOSE_CONTRACT, ref)
		if err != nil || len(res.GetParties()) != 1 {
			t.Fatalf("договор: %v, %v", res, err)
		}
		if d := res.GetParties()[0]; d.GetPhone() != "" || d.GetEmail() != "" || d.GetBinIin() == "" {
			t.Fatalf("договор: контакты раскрыты: %v", d)
		}
	}
	for _, m := range revealedOf(t, h, master.ID.String(), ref) {
		if slices.Contains(m.Fields, "phone") || slices.Contains(m.Fields, "email") {
			t.Fatalf("аудит договора: %+v", m)
		}
	}
}
