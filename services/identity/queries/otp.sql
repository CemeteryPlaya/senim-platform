-- name: RetireOtpCodes :many
-- Перед выдачей нового кода гасит прежние непогашенные коды номера (в той же транзакции):
-- у номера всегда не больше одного действующего кода, и после входа по последнему более
-- ранний код не оживает. Погашенные id нужны возврату (ReviveOtpCodes), если SMS не ушла.
UPDATE otp_codes SET consumed_at = sqlc.arg(now)::timestamptz
WHERE phone = $1 AND consumed_at IS NULL
RETURNING id;

-- name: InsertOtpCode :one
INSERT INTO otp_codes (phone, code_hash, expires_at, created_at)
VALUES ($1, $2, $3, $4)
RETURNING id;

-- name: DeleteOtpCode :exec
-- Код, SMS с которым точно не отправлена: войти по нему никто не сможет.
DELETE FROM otp_codes WHERE id = $1;

-- name: ReviveOtpCodes :execrows
-- Возвращает в действие коды, погашенные выдачей, которая не состоялась: человек продолжает входить по прежней SMS.
-- Истёкший код не оживает; если у номера уже есть действующий, второго не появится.
UPDATE otp_codes SET consumed_at = NULL
WHERE otp_codes.id = ANY(sqlc.arg(ids)::uuid[]) AND otp_codes.expires_at > sqlc.arg(now)::timestamptz
  AND NOT EXISTS (
      SELECT 1 FROM otp_codes active
      WHERE active.phone = otp_codes.phone AND active.consumed_at IS NULL AND active.expires_at > sqlc.arg(now)::timestamptz
  );

-- name: GetActiveOtp :one
-- Непогашенный и неистёкший код номера; RetireOtpCodes оставляет не больше одного.
SELECT * FROM otp_codes
WHERE phone = $1 AND consumed_at IS NULL AND expires_at > sqlc.arg(now)::timestamptz
ORDER BY created_at DESC
LIMIT 1;

-- name: CountOtpAttempt :one
-- Засчитывает попытку до сравнения кода (атомарно: параллельный перебор не обходит
-- предел). Нет строки в ответе — попытки исчерпаны или код уже погашен.
UPDATE otp_codes SET attempts = attempts + 1
WHERE id = $1 AND consumed_at IS NULL AND attempts < sqlc.arg(max_attempts)::int
RETURNING attempts;

-- name: ConsumeOtp :execrows
-- Условный UPDATE: из двух одновременных вводов одного кода погасит ровно один.
UPDATE otp_codes SET consumed_at = sqlc.arg(now)::timestamptz
WHERE id = $1 AND consumed_at IS NULL;

-- Сброс стенда (ResetStand): таблица otp_codes помечена senim:app-delete.
-- name: DeleteAllOtpCodes :execrows
DELETE FROM otp_codes;
