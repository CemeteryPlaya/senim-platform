package internal

import (
	"context"
	"errors"
	"log/slog"
)

var (
	// errOTPUndeliverable — этот номер не принимает SMS: повтор не поможет, нужен другой номер.
	errOTPUndeliverable = errors.New("номер не принимает SMS")
	// errOTPNotSent — код точно не отправлен.
	errOTPNotSent = errors.New("код не отправлен")
)

// OtpSender отправляет одноразовый код получателю. Провайдер выбирается конфигом
// (IDENTITY_OTP_PROVIDER): мок или SMSC.kz.
//
// nil — код принят к отправке или исход неизвестен (запрос ушёл, ответа нет; об этом — WARN в журнале): код в
// базе должен остаться действующим, SMS могла дойти. errOTPUndeliverable — номер не принимает SMS;
// errOTPNotSent и любая другая ошибка — код точно не отправлен, выдачу отменяет RequestOtp.
//
// Send укладывается в срок ctx. Причину отказа пишет в журнал сама реализация; ни в журнал, ни в ошибку
// она не кладёт номер телефона, код и ключ доступа (в том числе из ответа провайдера и URL запроса).
type OtpSender interface {
	Send(ctx context.Context, phone, code string) error
}

// mockSender ничего не отправляет; в лог пишет только факт отправки — без номера и кода.
type mockSender struct{ log *slog.Logger }

func (m mockSender) Send(ctx context.Context, _, _ string) error {
	m.log.InfoContext(ctx, "otp: мок-отправка кода")
	return nil
}
