package internal

import (
	"context"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5"

	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1/identityv1connect"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

func displayNameInvalid() error {
	return rpcError(connect.CodeInvalidArgument, "display_name_invalid", nil)
}

// displayNameRole — имя для обращения задают стороны сделки (заказчик, мастер); сотрудникам
// оно не задаётся (спека входа «телефон + имя», п. 4).
func displayNameRole(role string) bool { return role == "CLIENT" || role == "EXECUTOR" }

// SetDisplayName — имя для обращения своего аккаунта (users.display_name; не юридическое ФИО,
// его можно менять). Правило имени — displayName (display_name_invalid). Только активная роль
// CLIENT или EXECUTOR, иначе role_forbidden. То же имя ещё раз — тот же ответ без записи и
// аудита (условный UPDATE не находит строки). Аудит user.display_name_changed — без значения
// (только «было / стало задано»), в outbox в той же транзакции, что и запись.
//
// Порядок: вызывающий, ключ и имя (формат), сессия и роль (чтение), повтор по ключу, затем
// транзакция: пользователь и сессия под блокировкой, роль заново, условная запись, аудит.
func (s *Service) SetDisplayName(ctx context.Context, req *identityv1.SetDisplayNameRequest) (*identityv1.SetDisplayNameResponse, error) {
	if err := requireCaller(ctx, webCaller); err != nil {
		return nil, err
	}
	const op, method = "set_display_name", identityv1connect.IdentityServiceSetDisplayNameProcedure
	if !validIdempotencyKey(req.GetIdempotencyKey()) {
		return nil, invalidRequest()
	}
	name, ok := displayName(req.GetDisplayName())
	if !ok {
		return nil, displayNameInvalid()
	}
	sess, user, err := s.liveSession(ctx, op, req.GetSessionToken())
	if err != nil {
		return nil, err
	}
	if !displayNameRole(activeRole(user.Roles, user.DefaultRole, &sess.ActiveRole)) {
		return nil, roleForbidden()
	}
	resp := &identityv1.SetDisplayNameResponse{}
	err = s.idempotent(ctx, op, method, req.GetIdempotencyKey(), req, resp, func(tx pgx.Tx) error {
		now := s.now()
		sess, locked, err := lockedSession(ctx, tx, req.GetSessionToken(), now)
		if err != nil {
			return err
		}
		if locked.ID != user.ID {
			return sessionInvalid()
		}
		role := activeRole(locked.Roles, locked.DefaultRole, &sess.ActiveRole)
		if !displayNameRole(role) {
			return roleForbidden()
		}
		updated, err := store.New(tx).SetUserDisplayName(ctx, store.SetUserDisplayNameParams{ID: locked.ID, DisplayName: name, Now: ts(now)})
		if errors.Is(err, pgx.ErrNoRows) {
			resp.User = userProto(locked) // имя то же: без записи и аудита
			return nil
		}
		if err != nil {
			return err
		}
		if err := recordAudit(ctx, tx, updated, role, "user.display_name_changed",
			contactSet{locked.DisplayName.Valid}, contactSet{true}, now); err != nil {
			return err
		}
		resp.User = userProto(updated)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return resp, nil
}
