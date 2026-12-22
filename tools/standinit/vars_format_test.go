package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// senim проверяет stand.vars до первого вызова docker: на битой строке docker compose печатает её саму, а в ней может быть
// кусок секрета. bad — номер строки в отказе; 0 — файл проходит (compose его читает либо случай сомнительный).
// Что принимает compose, снято с docker compose v5.6.0; отказы сверяет TestVarsRefusalsMatchCompose.
var varsFormats = []struct {
	text string
	bad  int
}{
	// Обычный файл, комментарии, пустые строки, export, пробелы, CRLF.
	{"A=1\n", 0},
	{"A=1", 0},
	{"# c/d\n  # c/d\n\n \t\nA=1\n", 0},
	{"export A=1\nexport  B = 2\nexport\tC=3\nexport D\nexport\nexport=1\nexport =1\n", 0},
	{" A=1\nB =1\nC\t=1\nD= 1\n", 0},
	{"A=1\r\nB=\"x\"\r\n\r\n# c\r\n", 0},
	{"\xef\xbb\xbfA=1\n", 0},
	{"\u00a0A=1\n", 0},
	{"ключ=1\n", 0},
	{"\u00a0# c/d\nA=\u00a0\"x\nab/cd\n\"\n", 0},
	{"A.B-C[0]=1\n", 0},
	{"A: c/d\nB:c/d\n", 0},
	// Строка без «=»: compose молча берёт её как имя переменной.
	{"abcd\n", 0},
	{"abcd==\n", 0},
	{"=1\n", 0},
	{"ab cd=1\n", 0}, // compose откажет сам и содержимое не напечатает
	// Значения: в них можно почти всё.
	{"A=*/10 * * * *\nB=a/b+c==\nC={\"x\":1}\nD=1;E/=2\nF=x\"\nG=x \"y\nH=`x\n", 0},
	{"A=1 # ab/cd\nB=#ab/cd\nC=x#\"\n", 0},
	{"A=\"x y/z\"\nB='x y/z' # c/d\nC=\"\"\nD=''\nE=\"x\" F=2\n", 0},
	{"A=\"x\nab/cd\n\"\nB=2\n", 0},
	{"A='x\nab/cd\n'\nB=2\n", 0},
	{"A=\"a\\\"\nab/cd\n\"\n", 0},
	{"A=x$/y\nB=x$\nC=x$$/y\nD=x$1y\nE=$(b)\nF=\"$\"\n", 0},
	{"C='${/}'\nD=1 # ${/}\nE=$${/}\n", 0},
	// Чужой символ в имени: кусок секрета на отдельной строке.
	{"A=1\nc2Vj/cmV0\n", 2},
	{"A=1\nc2Vj+cmV0", 2},
	{"A=1\r\nc2Vj/cmV0\r\n", 2},
	{"# c\n\nA/B=c2Vj\n", 3},
	{"export A/B=c2Vj\n", 1},
	{"\"A\"=c2Vj\n", 1},
	{"A=x\\\nc2Vj/cmV0\n", 2},
	{"A=\"x\"c2Vj/cmV0\n", 1},
	{"A=\"x\nab/cd\"\nc2Vj/cmV0\n", 3},
	// Незакрытая кавычка: номер строки, где она открыта.
	{"A=1\nB=\"c2Vj\nC=3\n", 2},
	{"A= 'c2Vj\n", 1},
	// Незаконченная подстановка.
	{"A=1\nB=c2Vj${cmV0\n", 2},
	{"A=c2Vj${/}\n", 1},
	{"A=c2Vj${}\n", 1},
	{"A=\"c2Vj${}\"\n", 1},
	// Экранированный символ в кавычках разбор не обрывает.
	{"A=\"a\\\"b\"\nc2Vj/cmV0\n", 2},
}

// Знак $ в значении: docker compose молча подставил бы вместо «$имя» переменную, и до сервиса дошёл бы обрезок секрета.
// want — что получит сервис; пусто — senim отказывает и называет переменную. Обе колонки сверяет с настоящим compose
// TestDollarMatchesCompose.
var dollarValues = []struct{ text, want string }{
	{`c2Vj$cmV0`, ""},
	{`c2Vj$_x`, ""},
	{`c2Vj${cmV0}`, ""},
	{`c2Vj${cmV0:-1}`, ""},
	{`c2Vj$$$cmV0`, ""},
	{`c2Vj\$cmV0`, ""},
	{`"c2Vj$cmV0"`, ""},
	{`"c2Vj\\$cmV0"`, ""},
	{`"c2Vj # $cmV0"`, ""},
	{"\"c2Vj\n$cmV0\"", ""},
	{`c2Vj# $cmV0`, ""},
	{`АРНА$cmV0`, ""},
	{`c2Vj$$cmV0`, "c2Vj$cmV0"},
	{`c2Vj$${cmV0}`, "c2Vj${cmV0}"},
	{`"c2Vj$$cmV0"`, "c2Vj$cmV0"},
	{`"c2Vj\$cmV0"`, "c2Vj$cmV0"},
	{`'c2Vj$cmV0'`, "c2Vj$cmV0"},
	{`'c2Vj${cmV0}'`, "c2Vj${cmV0}"},
	{"'c2Vj\n$cmV0'", "c2Vj\n$cmV0"},
	{`c2Vj$1$-$`, "c2Vj$1$-$"},
	{`c2Vj # $cmV0`, "c2Vj"},
}

func TestSenimRefusesSubstitution(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
	good := d.read("stand.vars")
	line := strconv.Itoa(strings.Count(good, "\n") + 1)
	for _, c := range dollarValues {
		d.write(d.path("stand.vars"), good+"SMS_HTTP_TOKEN="+c.text+"\n", 0o600)
		if c.want != "" {
			d.mustRun("logs")
			continue
		}
		d.mustRefuse("строка "+line+": в значении SMS_HTTP_TOKEN знак $", "logs")
		out, _, _ := d.run("logs")
		if !strings.Contains(out, "$$") || !strings.Contains(out, "одинарные кавычки") {
			t.Errorf("%q: не сказано, как записать:\n%s", c.text, out)
		}
		for _, secret := range []string{"c2Vj", "cmV0"} {
			if strings.Contains(out, secret) {
				t.Errorf("%q: содержимое в отказе:\n%s", c.text, out)
			}
		}
	}
	// То, что пишет сам init, проходит в обоих режимах.
	for _, mode := range modes {
		dir, _ := genVars(t, mode)
		d := newDir(t, mode, "", map[string]string{"mode": mode + "\n", "stand.vars": readFile(t, filepath.Join(dir, varsFile))})
		d.mustRun("logs")
	}
}

func TestDollarMatchesCompose(t *testing.T) {
	if err := exec.Command("docker", "compose", "version").Run(); err != nil {
		t.Skip("нет docker compose: ", err)
	}
	dir := t.TempDir()
	compose, vars := filepath.Join(dir, "compose.yaml"), filepath.Join(dir, "x.vars")
	if err := os.WriteFile(compose, []byte("services:\n  probe:\n    image: x\n    environment:\n      V: ${SMS_HTTP_TOKEN:-}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range dollarValues {
		if err := os.WriteFile(vars, []byte("SMS_HTTP_TOKEN="+c.text+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("docker", "compose", "-p", "senim-vars-test", "-f", compose, "--env-file", vars, "config", "--format", "json") //nolint:gosec // G204: свои файлы
		out, err := cmd.Output()
		if err != nil {
			t.Errorf("%q: compose файл не читает: %v", c.text, err)
			continue
		}
		var got struct {
			Services struct {
				Probe struct{ Environment struct{ V string } }
			}
		}
		if err := json.Unmarshal(out, &got); err != nil {
			t.Fatal(err)
		}
		// config печатает файл compose, поэтому $ значения в нём снова удвоен.
		v := strings.ReplaceAll(got.Services.Probe.Environment.V, "$$", "$")
		if c.want != "" && v != c.want {
			t.Errorf("%q: сервис получит %q, ожидалось %q", c.text, v, c.want)
		}
		if c.want == "" && strings.Contains(v, "$") && !strings.HasSuffix(v, "$") {
			t.Errorf("%q: compose ничего не подставляет (%q), а senim отказывает", c.text, v)
		}
	}
}

func TestSenimVarsFormat(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
	good := d.read("stand.vars")
	shift := strings.Count(good, "\n")
	for _, c := range varsFormats {
		// BOM бывает только в начале файла: тогда проверяемый текст — первым.
		text := good + c.text
		if strings.HasPrefix(c.text, "\xef") {
			text = c.text + good
		}
		d.write(d.path("stand.vars"), text, 0o600)
		if c.bad == 0 {
			d.mustRun("logs")
			continue
		}
		d.mustRefuse("строка "+strconv.Itoa(c.bad+shift)+":", "logs")
		out, _, _ := d.run("logs")
		for _, secret := range []string{"c2Vj", "cmV0"} {
			if strings.Contains(out, secret) {
				t.Errorf("%q: содержимое в отказе:\n%s", c.text, out)
			}
		}
		if d.read("stand.vars") != text {
			t.Errorf("%q: отказ изменил файл", c.text)
		}
	}
	// Файл без метки режима: отказ — раньше, чем senim что-то допишет.
	d.remove("mode")
	d.write(d.path("stand.vars"), strings.Replace(good, standLine, "", 1)+"c2Vj/cmV0\n", 0o600)
	d.mustRefuse("строка ", "up")
	if d.exists("mode") {
		t.Error("отказ пометил каталог")
	}
}

// Отвергнутое senim отвергает и сам compose: рабочий файл проверка не запирает.
func TestVarsRefusalsMatchCompose(t *testing.T) {
	if err := exec.Command("docker", "compose", "version").Run(); err != nil {
		t.Skip("нет docker compose: ", err)
	}
	dir := t.TempDir()
	compose, vars := filepath.Join(dir, "compose.yaml"), filepath.Join(dir, "x.vars")
	if err := os.WriteFile(compose, []byte("services: {}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range varsFormats {
		if c.bad == 0 {
			continue
		}
		if err := os.WriteFile(vars, []byte(c.text), 0o600); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("docker", "compose", "-p", "senim-vars-test", "-f", compose, "--env-file", vars, "config", "-q") //nolint:gosec // G204: свои файлы
		if out, err := cmd.CombinedOutput(); err == nil {
			t.Errorf("%q: compose файл читает, а senim отказывает\n%s", c.text, out)
		}
	}
}
