package internal

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	identityv1 "github.com/CemeteryPlaya/senim-platform/gen/go/senim/identity/v1"
	"github.com/CemeteryPlaya/senim-platform/services/identity/internal/store"
)

const (
	// userSessionTTL — срок сессии покупателя и мастера (ADR-022): 400 дней от входа, дольше
	// браузеры cookie не хранят. Простоя у неё нет: каждый новый вход — платная SMS.
	userSessionTTL = 400 * day
	// staffSessionTTL и staffIdleTimeout — срок и простой сессии сотрудника (оператор,
	// замерщик, администратор): он видит чужие данные и подтверждает деньги.
	staffSessionTTL  = 8 * hour
	staffIdleTimeout = 30 * time.Minute
	// maxUserAgent — предел длины user_agent в рунах.
	maxUserAgent = 300
	// sessionTokenConstraint — уникальный индекс sessions.token_hash (имя по умолчанию).
	sessionTokenConstraint = "sessions_token_hash_key"
)

// sessionOpenedByOtp — способ открытия сессии (sessions.opened_by): VerifyOtp, человек ввёл
// код из SMS. Другого способа входа нет; значение 'demo' — только у старых строк (0012).
const sessionOpenedByOtp = "otp"

// staffRoles — роли сотрудников площадки: короткая сессия, роль не совмещается с другими и не
// выдаётся через GrantRole (ограничение users_staff_role_alone — та же тройка).
var staffRoles = []string{"OPERATOR", "MEASURER", "ADMIN"}

// isStaff — у пользователя роль сотрудника (оператор, замерщик, администратор).
func isStaff(roles []string) bool {
	return slices.ContainsFunc(roles, func(r string) bool { return slices.Contains(staffRoles, r) })
}

// sessionDeadlines — когда сессия закончится: в любом случае (expires) и если человек больше
// не придёт (idle). Считается по нынешним ролям пользователя, а не по записанному при входе
// сроку: покупатель, которого сделали сотрудником, не сохраняет длинную сессию.
func sessionDeadlines(sess store.Session, roles []string) (expires, idle time.Time) {
	expires = sess.ExpiresAt.Time
	if !isStaff(roles) {
		return expires, expires
	}
	if staff := sess.CreatedAt.Time.Add(staffSessionTTL); staff.Before(expires) {
		expires = staff
	}
	return expires, sess.LastSeenAt.Time.Add(staffIdleTimeout)
}

// createSession вставляет сессию для токена, который сгенерировал web. В базе лежит только
// sha256 токена. asRole пуст — активна роль по умолчанию. Выдана ли asRole пользователю,
// createSession не проверяет: это дело вызывающего (Task 9). openedBy — sessionOpenedBy*.
func createSession(ctx context.Context, tx pgx.Tx, user store.User, token, userAgent, asRole, openedBy string, now time.Time) (store.Session, error) {
	ttl := userSessionTTL
	if isStaff(user.Roles) {
		ttl = staffSessionTTL
	}
	if asRole == "" {
		asRole = user.DefaultRole
	}
	if r := []rune(userAgent); len(r) > maxUserAgent {
		userAgent = string(r[:maxUserAgent])
	}
	sum := sha256.Sum256([]byte(token))
	sess, err := store.New(tx).InsertSession(ctx, store.InsertSessionParams{
		TokenHash:  sum[:],
		UserID:     user.ID,
		ActiveRole: asRole,
		UserAgent:  userAgent,
		CreatedAt:  pgtype.Timestamptz{Time: now, Valid: true},
		ExpiresAt:  pgtype.Timestamptz{Time: now.Add(ttl), Valid: true},
		OpenedBy:   openedBy,
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == sessionTokenConstraint {
		// Токен уже принадлежит другой сессии (повтор токена с новым ключом, гонка).
		return store.Session{}, rpcError(connect.CodeInvalidArgument, "session_token_invalid", nil)
	}
	if err != nil {
		return store.Session{}, fmt.Errorf("запись сессии: %w", err)
	}
	return sess, nil
}

// roleProto переводит имя роли из базы («CLIENT») в enum.
func roleProto(name string) identityv1.Role {
	return identityv1.Role(identityv1.Role_value["ROLE_"+name])
}

// userProto — пользователь в ответах сервиса.
func userProto(u store.User) *identityv1.User {
	roles := make([]identityv1.Role, 0, len(u.Roles))
	for _, r := range u.Roles {
		roles = append(roles, roleProto(r))
	}
	out := &identityv1.User{
		Id:          u.ID.String(),
		Phone:       u.Phone,
		DefaultRole: roleProto(u.DefaultRole),
		Roles:       roles,
		Seeded:      u.Seeded,
		CreatedAt:   timestamppb.New(u.CreatedAt.Time),
		DisplayName: u.DisplayName.String,
	}
	if u.BlockedAt.Valid {
		out.BlockedAt = timestamppb.New(u.BlockedAt.Time)
	}
	return out
}

// sessionProto — сессия в ответах сервиса; токена в ней нет. Второй фактор нужен сессии
// оператора и администратора (needsMfa); mfa_verified_at — когда он пройден в этой сессии
// (пусто — не пройден). roles — выданные роли пользователя: от них зависят сроки.
func sessionProto(s store.Session, roles []string) *identityv1.Session {
	expires, idle := sessionDeadlines(s, roles)
	out := &identityv1.Session{
		Id:            s.ID.String(),
		ActiveRole:    roleProto(s.ActiveRole),
		ExpiresAt:     timestamppb.New(expires),
		IdleExpiresAt: timestamppb.New(idle),
		MfaRequired:   needsMfa(s.ActiveRole),
	}
	if s.MfaVerifiedAt.Valid {
		out.MfaVerifiedAt = timestamppb.New(s.MfaVerifiedAt.Time)
	}
	return out
}
