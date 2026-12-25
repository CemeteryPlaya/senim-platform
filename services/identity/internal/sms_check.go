package internal

import (
	"context"
	"errors"
	"flag"
	"io"
	"log/slog"
	"net/url"
	"time"

	"github.com/CemeteryPlaya/senim-platform/pkg/config"
)

// smsCheckTimeout — предел обоих запросов identity sms-check.
const smsCheckTimeout = 15 * time.Second

// smscReasons — что значит код ошибки SMSC (https://smsc.kz/api/http/): текст самой SMSC в журнал не идёт, в нём бывает
// номер.
var smscReasons = map[int64]string{
	1: "ошибка в параметрах запроса",
	2: "неверный ключ API, или адрес сервера не в списке разрешённых IP",
	3: "недостаточно денег на счёте SMSC",
	4: "адрес сервера временно заблокирован из-за частых ошибок в запросах",
	5: "неверный формат даты",
	6: "текст или имя отправителя запрещены",
	7: "неверный формат номера телефона",
	8: "SMS на этот номер не может быть доставлена",
	9: "слишком частые или одновременные запросы, повторите через минуту",
}

// SMSCheck — подкоманда «identity sms-check --phone <E.164>» (её запускает senim sms-check): баланс SMSC.kz и цена SMS с
// кодом на этот номер. SMS не отправляется, база не нужна; читаются только IDENTITY_SMSC_*. Ключ и номер не печатаются.
// Доставку и регистрацию имени отправителя команда не проверяет.
func SMSCheck(ctx context.Context, src config.Source, log *slog.Logger, args []string) error {
	fs := flag.NewFlagSet("sms-check", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	rawPhone := fs.String("phone", "", "телефон в E.164")
	// Ошибка разбора не приводится: в ней бывает сам аргумент, то есть номер.
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return errors.New("sms-check: нужен один аргумент: --phone <E.164>")
	}
	phone, ok := parsePhone(*rawPhone)
	if !ok {
		return errors.New("sms-check: --phone: нужен мобильный номер РК (+77001234567)")
	}
	cfg, err := LoadSMSCheck(src)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, smsCheckTimeout)
	defer cancel()
	return newSMSCSender(cfg, log).check(ctx, phone)
}

// check спрашивает у SMSC баланс и цену SMS с кодом на номер phone.
func (s *smscSender) check(ctx context.Context, phone string) error {
	reply, err := s.call(ctx, smscBalancePath, url.Values{})
	if err == nil && reply.Balance == "" {
		err = errSMSCUnparsed
	}
	if err != nil {
		return s.checkFailed(ctx, "sms-check: баланс не получен", err)
	}
	s.log.InfoContext(ctx, "sms-check: баланс SMSC", "balance", reply.Balance.String())

	form := s.message(phone, "000000")
	form.Set("cost", "1") // SMSC считает стоимость и ничего не отправляет
	reply, err = s.call(ctx, smscSendPath, form)
	if err == nil && (reply.Cost == "" || reply.Cnt == "") {
		err = errSMSCUnparsed
	}
	if err != nil {
		return s.checkFailed(ctx, "sms-check: цена SMS не получена", err)
	}
	s.log.InfoContext(ctx, "sms-check: цена SMS с кодом (сама SMS не отправлена)", "cost", reply.Cost.String(), "cnt", reply.Cnt.String())
	return nil
}

// checkFailed пишет в журнал причину: у отказа SMSC — код и что он значит.
func (s *smscSender) checkFailed(ctx context.Context, msg string, err error) error {
	var refusal *smscRefusal
	if errors.As(err, &refusal) {
		reason := smscReasons[refusal.smscError]
		if reason == "" {
			reason = "ошибки нет в описании API SMSC"
		}
		s.log.ErrorContext(ctx, msg, "smsc_error", refusal.smscError, "http_status", refusal.httpStatus, "reason", reason)
	} else {
		s.log.ErrorContext(ctx, msg, "reason", err.Error())
	}
	return errors.New("sms-check: проверка не пройдена")
}
