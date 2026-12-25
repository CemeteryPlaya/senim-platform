package internal

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/pkg/pii"
)

const correctedName = "Сапаров Ерлан Маратович"

func (h *harness) correctPerson(token, fullName, iin, key string) (*identityv1.CorrectPersonResponse, error) {
	h.t.Helper()
	return idc(h, "web", func(ctx context.Context, c identityv1connect.IdentityServiceClient) (*identityv1.CorrectPersonResponse, error) {
		return c.CorrectPerson(ctx, &identityv1.CorrectPersonRequest{SessionToken: token, FullName: fullName, Iin: iin, IdempotencyKey: key})
	})
}

func (h *harness) mustCorrectPerson(token, fullName, iin string) *identityv1.Person {
	h.t.Helper()
	res, err := h.correctPerson(token, fullName, iin, h.key())
	if err != nil {
		h.t.Fatalf("CorrectPerson: %v", err)
	}
	return res.GetPerson()
}

// correctionsOf — after_json событий user.identity.corrected пользователя.
func correctionsOf(t *testing.T, h *harness, userID string, values ...string) []correctedAudit {
	t.Helper()
	var out []correctedAudit
	for _, e := range h.auditOf(userID, "user.identity.corrected") {
		noValues(t, e, values...)
		var a correctedAudit
		if err := json.Unmarshal([]byte(e.GetAfterJson()), &a); err != nil {
			t.Fatalf("after_json: %v", err)
		}
		out = append(out, a)
	}
	return out
}

// Ошибочный ИИН исправляется: в базе новый шифртекст, индекс и 4 цифры, прежний номер свободен,
// в аудите — только «что изменилось».
func TestCorrectPersonIIN(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	wrong, right := freshIIN(t), freshIIN(t)
	h.mustRecordPerson(token, testFullName, wrong)

	key := h.key()
	res, err := h.correctPerson(token, " Сапаров  Ерлан Маратович ", right, key)
	if err != nil {
		t.Fatalf("CorrectPerson: %v", err)
	}
	want := &identityv1.Person{UserId: u.ID.String(), FullName: correctedName, IinLast4: right[8:]}
	if !proto.Equal(res.GetPerson(), want) {
		t.Fatalf("person = %v, want %v", res.GetPerson(), want)
	}
	row, _ := h.personRow(u.ID)
	if !bytes.Equal(row.IinHash, pii.NewIndex(testIndexKey).Of(pii.DomainIIN, right)) || h.open(row.IinEnc.String, personIINAAD(u.ID)) != right {
		t.Fatal("в базе не новый ИИН")
	}
	if got := correctionsOf(t, h, u.ID.String(), wrong, right, wrong[8:], right[8:], "Сапаров"); len(got) != 1 || got[0] != (correctedAudit{FullNameChanged: true, IINChanged: true}) {
		t.Fatalf("аудит: %+v", got)
	}
	// Повтор по тому же ключу — тот же ответ, второго эффекта нет.
	if again, err := h.correctPerson(token, " Сапаров  Ерлан Маратович ", right, key); err != nil || !proto.Equal(again, res) {
		t.Fatalf("повтор по ключу: %v, %v", again, err)
	}
	if got := correctionsOf(t, h, u.ID.String()); len(got) != 1 {
		t.Fatalf("событий %d, want 1", len(got))
	}
	// Прежний ИИН освободился: его укажет тот, чей он.
	_, owner := h.client()
	h.mustRecordPerson(owner, "Иван Петров", wrong)
	// Подпись сверяется уже с новым номером.
	if v, err := h.verifySigner(u.ID.String(), right, sideClient); err != nil || !v.GetMatches() {
		t.Fatalf("сверка с новым ИИН: %v, %v", v, err)
	}
	if v, err := h.verifySigner(u.ID.String(), wrong, sideClient); err != nil || v.GetMatches() {
		t.Fatalf("сверка с прежним ИИН: %v, %v", v, err)
	}
	if logs := h.logs.String(); strings.Contains(logs, wrong) || strings.Contains(logs, right) {
		t.Fatal("ИИН в логе")
	}
}

// ИИН не прислан — меняется только ФИО; те же данные — без записи, аудита и попытки.
func TestCorrectPersonNameOnlyAndNoop(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	iin := freshIIN(t)
	h.mustRecordPerson(token, testFullName, iin)
	before, _ := h.personRow(u.ID)

	if p := h.mustCorrectPerson(token, correctedName, ""); p.GetFullName() != correctedName || p.GetIinLast4() != iin[8:] {
		t.Fatalf("person = %v", p)
	}
	after, _ := h.personRow(u.ID)
	if after.IinEnc != before.IinEnc || !bytes.Equal(after.IinHash, before.IinHash) {
		t.Fatal("ИИН изменился")
	}
	// Повторы с тем же ФИО и ИИН — сколько угодно: лимит перебора они не тратят.
	for range personMaxAttempts + 2 {
		h.mustCorrectPerson(token, correctedName, "")
		h.mustCorrectPerson(token, correctedName, iin)
	}
	if got := correctionsOf(t, h, u.ID.String()); len(got) != 1 || got[0] != (correctedAudit{FullNameChanged: true}) {
		t.Fatalf("аудит: %+v", got)
	}
}

func TestCorrectPersonValidation(t *testing.T) {
	h := newHarness(t, nil)
	u, token := h.client()
	iin := freshIIN(t)
	// ИИН ещё не записан — исправлять нечего.
	_, err := h.correctPerson(token, testFullName, iin, h.key())
	h.wantRefusal(err, connect.CodeFailedPrecondition, "person_missing")
	if _, ok := h.personRow(u.ID); ok {
		t.Fatal("строка persons появилась после отказа")
	}
	h.mustRecordPerson(token, testFullName, iin)

	_, err = h.correctPerson(token, testFullName, "123", h.key())
	h.wantRefusal(err, connect.CodeInvalidArgument, "iin_invalid")
	_, err = h.correctPerson(token, "Ерлан", freshIIN(t), h.key())
	h.wantRefusal(err, connect.CodeInvalidArgument, "full_name_invalid")
	_, err = h.correctPerson(token, testFullName, freshIIN(t), "")
	h.wantRefusal(err, connect.CodeInvalidArgument, "invalid_request")
	_, err = h.correctPerson(newToken(t), testFullName, freshIIN(t), h.key())
	h.wantRefusal(err, connect.CodeUnauthenticated, "session_invalid")
	if row, _ := h.personRow(u.ID); row.IinLast4.String != iin[8:] {
		t.Fatal("ИИН изменился после отказов")
	}
}

// Чужой ИИН — iin_taken, свой прежний остаётся; перебор ограничен той же пятёркой попыток в час,
// что и запись (RecordPerson тратит из неё же).
func TestCorrectPersonIINTakenAndLimit(t *testing.T) {
	h := newHarness(t, nil)
	_, ownerToken := h.client()
	taken := freshIIN(t)
	h.mustRecordPerson(ownerToken, testFullName, taken)

	prober, token := h.client()
	own := freshIIN(t)
	h.mustRecordPerson(token, testFullName, own) // первая попытка из пяти
	for range personMaxAttempts - 1 {
		_, err := h.correctPerson(token, testFullName, taken, h.key())
		h.wantRefusal(err, connect.CodeAlreadyExists, "iin_taken")
	}
	_, err := h.correctPerson(token, testFullName, freshIIN(t), h.key())
	h.wantRefusal(err, connect.CodeResourceExhausted, "person_too_many_attempts")
	if row, _ := h.personRow(prober.ID); row.IinLast4.String != own[8:] {
		t.Fatal("свой ИИН изменился")
	}
	if got := correctionsOf(t, h, prober.ID.String()); len(got) != 0 {
		t.Fatalf("аудит при отказах: %+v", got)
	}
	h.clock.advance(personAttemptWindow + time.Second)
	h.mustCorrectPerson(h.session(prober), testFullName, freshIIN(t))
}

// Личность можно исправить, пока документы не поданы или отклонены; на проверке и
// подтверждённые — person_locked, и попытка не тратится.
func TestCorrectPersonByKycStatus(t *testing.T) {
	for status, allowed := range map[string]bool{kycNotSubmitted: true, kycRejected: true, kycPending: false, kycVerified: false} {
		t.Run(status, func(t *testing.T) {
			h := newHarness(t, nil)
			u, token := h.executor()
			iin := freshIIN(t)
			h.mustRecordPerson(token, testFullName, iin)
			h.mustRegisterParty(&identityv1.RegisterPartyRequest{SessionToken: token, LegalForm: formIP, LegalName: "ИП Сапаров", SignerFullName: testFullName})
			h.setKyc(u.ID, status, status != kycNotSubmitted, h.clock.now())

			if allowed {
				next := freshIIN(t)
				h.mustCorrectPerson(token, testFullName, next)
				// Реквизиты стороны прежние, пока анкету не подали заново: она возьмёт новый ИИН.
				if p, _ := h.partyRow(u.ID); p.BinIinLast4 != iin[8:] {
					t.Fatalf("сторона изменилась: %s", p.BinIinLast4)
				}
				party := h.mustRegisterParty(&identityv1.RegisterPartyRequest{SessionToken: token, LegalForm: formIP, LegalName: "ИП Сапаров", SignerFullName: testFullName})
				if party.GetBinIinLast4() != next[8:] {
					t.Fatalf("повторная анкета: %s, want %s", party.GetBinIinLast4(), next[8:])
				}
				return
			}
			for range personMaxAttempts + 1 {
				_, err := h.correctPerson(token, testFullName, freshIIN(t), h.key())
				h.wantRefusal(err, connect.CodeFailedPrecondition, "person_locked")
			}
			_, err := h.correctPerson(token, correctedName, "", h.key())
			h.wantRefusal(err, connect.CodeFailedPrecondition, "person_locked")
			if row, _ := h.personRow(u.ID); row.IinLast4.String != iin[8:] || row.FullName.String != testFullName {
				t.Fatal("личность изменилась")
			}
		})
	}
}

// Два человека одновременно меняют ИИН на один и тот же: ровно один успех и один iin_taken.
func TestCorrectPersonIINTakenRace(t *testing.T) {
	h := newHarness(t, nil)
	iin := freshIIN(t)
	errs := make([]error, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range errs {
		_, token := h.client()
		h.mustRecordPerson(token, testFullName, freshIIN(t))
		key := h.key()
		wg.Go(func() {
			<-start
			_, errs[i] = h.correctPerson(token, testFullName, iin, key)
		})
	}
	close(start)
	wg.Wait()
	ok, taken := 0, 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		if code, reason := callerRefusal(err); code == connect.CodeAlreadyExists && reason == "iin_taken" {
			taken++
			continue
		}
		t.Errorf("неожиданный отказ: %v", err)
	}
	if ok != 1 || taken != 1 {
		t.Fatalf("успехов %d, iin_taken %d; want 1 и 1", ok, taken)
	}
}
