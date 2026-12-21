package internal

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	eventsv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/events/v1"
	"github.com/CemeteryPlaya/senim-platform/pkg/dbx"
	"github.com/CemeteryPlaya/senim-platform/pkg/outbox"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

// staffGrant — подкоманда выдачи роли сотрудника: grant-admin или grant-operator. Правила у них одни, различаются роль и
// тексты.
type staffGrant struct {
	command string // имя подкоманды: префикс ошибок, действующее лицо аудита (actor_kind "cli") — "identity.<command>"
	role    string
	who     string // кто это, в именительном падеже
	whose   string // чья роль и чей телефон, в родительном
}

var (
	adminGrant    = staffGrant{command: "grant-admin", role: adminRole, who: "администратор", whose: "администратора"}
	operatorGrant = staffGrant{command: "grant-operator", role: mfaRole, who: "оператор", whose: "оператора"}
)

// grantAdmin — тело identity grant-admin (правила — grantStaff).
func grantAdmin(ctx context.Context, pool *pgxpool.Pool, phone string, now time.Time) (userID uuid.UUID, granted bool, err error) {
	return grantStaff(ctx, pool, adminGrant, phone, now)
}

// grantStaff — тело grant-admin и grant-operator: в одной транзакции делает номер phone
// сотрудником g. Номера нет — создаёт пользователя с единственной ролью g.role (она же
// роль по умолчанию), пишет RoleGranted и аудит user.role_granted (actor_kind "cli").
// Роль уже есть — без изменений и без событий (granted=false). Заблокированный
// пользователь или номер с другими ролями — ошибка без изменений: сотрудник не
// совмещает роли, блокировку команда не снимает. Ошибки не содержат телефона.
func grantStaff(ctx context.Context, pool *pgxpool.Pool, g staffGrant, phone string, now time.Time) (userID uuid.UUID, granted bool, err error) {
	err = dbx.InTx(ctx, pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		user, err := q.GetUserByPhone(ctx, phone)
		if errors.Is(err, pgx.ErrNoRows) {
			user, err = q.CreateUser(ctx, store.CreateUserParams{Phone: phone, Roles: []string{g.role}, DefaultRole: g.role})
			if isUniqueViolation(err, usersPhoneConstraint) {
				return errors.New(g.command + ": номер добавлен параллельно — повторите команду")
			}
			if err != nil {
				return err
			}
			userID, granted = user.ID, true
			if _, err := outbox.Add(ctx, tx, ServiceID, subjectRoleGranted, "senim.events.v1.RoleGranted",
				&eventsv1.RoleGranted{UserId: user.ID.String(), Role: roleProto(g.role)}); err != nil {
				return err
			}
			return writeAudit(ctx, tx, auditActor{kind: "cli", id: "identity." + g.command}, user.ID.String(), "user.role_granted", nil, map[string]string{"role": g.role}, now)
		}
		if err != nil {
			return err
		}
		if user, err = q.LockUser(ctx, user.ID); err != nil {
			return err
		}
		userID = user.ID
		if user.BlockedAt.Valid {
			return errors.New(g.command + ": пользователь заблокирован")
		}
		if !slices.Equal(user.Roles, []string{g.role}) {
			return errors.New(g.command + ": у номера уже есть роли — " + g.who + " не совмещает роли")
		}
		return nil
	})
	return userID, granted, err
}
