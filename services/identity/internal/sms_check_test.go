package internal

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"

	"github.com/CemeteryPlaya/senim-platform/pkg/logging"
)

// checkSMSC выполняет проверку по адресам bases и возвращает вывод команды. Он снимается дважды: через логгер сервиса —
// владелец должен увидеть все поля — и без маскировки, чтобы утечку не скрыл логгер.
func checkSMSC(t *testing.T, sender string, bases ...string) (string, error) {
	t.Helper()
	var output string
	var result error
	for _, newLog := range []func(io.Writer) *slog.Logger{
		func(w io.Writer) *slog.Logger { return slog.New(slog.NewJSONHandler(w, nil)) },
		func(w io.Writer) *slog.Logger { return logging.New(w, ServiceID, slog.LevelInfo) },
	} {
		logs := &syncLog{}
		s := newSMSCSender(SMSCConfig{APIKey: smscTestKey, Sender: sender}, newLog(logs))
		s.bases = bases
		result = s.check(context.Background(), smscTestPhone)
		output = logs.String()
		wantNoSMSCSecrets(t, "вывод", output)
		if result != nil {
			wantNoSMSCSecrets(t, "ошибка", result.Error())
		}
	}
	return output, result
}

func wantInOutput(t *testing.T, output string, fields ...string) {
	t.Helper()
	for _, f := range fields {
		if !strings.Contains(output, f) {
			t.Errorf("в выводе нет %s: %s", f, output)
		}
	}
}

// smscCheckServer отвечает на balance.php телом balance, на send.php — телом price. Запрос send.php без cost=1 настоящий
// SMSC отправил бы как SMS, поэтому здесь это провал теста.
func smscCheckServer(t *testing.T, balance, price string) *smscStub {
	t.Helper()
	return startSMSC(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.RawQuery != "" || r.PostForm.Get("apikey") != smscTestKey || r.PostForm.Get("fmt") != "3" {
			t.Errorf("%s %s: ключ должен быть в теле POST: параметры адреса %q, тело %v", r.Method, r.URL.Path, r.URL.RawQuery, r.PostForm)
		}
		switch r.URL.Path {
		case "/sys/balance.php":
			_, _ = io.WriteString(w, balance)
		case "/sys/send.php":
			if r.PostForm.Get("cost") != "1" {
				t.Error("send.php без cost=1: SMS ушла бы на самом деле")
			}
			_, _ = io.WriteString(w, price)
		default:
			t.Errorf("неожиданный метод %s", r.URL.Path)
		}
	})
}

func TestSMSCheckReportsBalanceAndCost(t *testing.T) {
	for _, bodies := range [][2]string{
		{`{"balance":"1523.40"}`, `{"cost":"17.5","cnt":1}`},
		{`{"balance":1523.40,"credit":"100"}`, `{"cost":17.5,"cnt":"1"}`},
	} {
		srv := smscCheckServer(t, bodies[0], bodies[1])
		output, err := checkSMSC(t, "ARNA", srv.URL)
		if err != nil {
			t.Fatalf("%v: %s", err, output)
		}
		wantInOutput(t, output, `"balance":"1523.40"`, `"cost":"17.5"`, `"cnt":"1"`)
		// Цена — та же, что у настоящей SMS с кодом: параметры те же, отличается только cost.
		want := newSMSCSender(SMSCConfig{Sender: "ARNA"}, nil).message(smscTestPhone, "000000")
		for k, v := range map[string]string{"apikey": smscTestKey, "fmt": "3", "cost": "1"} {
			want[k] = []string{v}
		}
		if got := srv.request().PostForm; !reflect.DeepEqual(got, url.Values(want)) {
			t.Errorf("параметры цены %v, want %v", got, want)
		}
	}
}

// Отказ: код и пояснение видны владельцу (их не должен скрыть логгер), команда кончается ошибкой.
func TestSMSCheckExplainsRefusal(t *testing.T) {
	for n := 1; n <= 9; n++ {
		refusal := fmt.Sprintf(`{"error":"error for %s","error_code":%d,"id":5}`, smscTestPhone, n)
		for stage, bodies := range map[string][2]string{
			"баланс": {refusal, `{"cost":"17.5","cnt":1}`},
			"цена":   {`{"balance":"10"}`, refusal},
		} {
			srv := smscCheckServer(t, bodies[0], bodies[1])
			output, err := checkSMSC(t, "", srv.URL)
			if err == nil {
				t.Errorf("%s, код %d: команда завершилась успехом", stage, n)
			}
			if smscReasons[int64(n)] == "" {
				t.Fatalf("у кода %d нет пояснения", n)
			}
			wantInOutput(t, output, fmt.Sprintf(`"smsc_error":%d`, n), smscReasons[int64(n)])
			if stage == "баланс" && srv.request().URL.Path != "/sys/balance.php" {
				t.Errorf("код %d: после отказа на балансе спрошена и цена", n)
			}
		}
	}
	output, err := checkSMSC(t, "", smscServer(t, http.StatusForbidden, "<html></html>").URL)
	if err == nil {
		t.Error("HTTP 403: команда завершилась успехом")
	}
	wantInOutput(t, output, `"http_status":403`)
}

// Адрес недоступен или отвечает не тот: в выводе причина — без адреса запроса, ключа и номера.
func TestSMSCheckNoAnswer(t *testing.T) {
	output, err := checkSMSC(t, "", closedAddr(t), closedAddr(t))
	if err == nil {
		t.Error("нет соединения: команда завершилась успехом")
	}
	wantInOutput(t, output, `"reason":"dial tcp`)
	if strings.Contains(output, "/sys/") {
		t.Errorf("в выводе адрес запроса: %s", output)
	}

	output, err = checkSMSC(t, "", smscServer(t, http.StatusOK, "<html>"+smscTestPhone+"</html>").URL)
	if err == nil {
		t.Error("ответ не от SMSC: команда завершилась успехом")
	}
	wantInOutput(t, output, errSMSCUnparsed.Error())

	// Ответ разобран, но ожидаемых полей в нём нет.
	for _, bodies := range [][2]string{{`{}`, `{}`}, {`{"balance":"10"}`, `{"cnt":1}`}, {`{"balance":"10"}`, `{"cost":"1"}`}} {
		if output, err := checkSMSC(t, "", smscCheckServer(t, bodies[0], bodies[1]).URL); err == nil {
			t.Errorf("%v: команда завершилась успехом: %s", bodies, output)
		}
	}
}
