package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Команда senim (deploy/vps/senim) с поддельными docker, id, uname, chown и curl: режим каталога и пара файлов compose.
// Настоящие init и up гоняет deploy/vps/smoke.sh (задача CI vps-smoke).

// fakeCommands — команды, которые senim зовёт из PATH. docker пишет аргументы строкой в $FAKE_LOG; «backup now» кладёт
// набор с манифестом, как backup-entrypoint.sh. Тома базы нет, пока нет $FAKE_VOLUME.
var fakeCommands = map[string]string{
	"id":    `echo 0`,
	"uname": `echo Linux`,
	"chown": `exit 0`,
	"curl":  `exit 1`,
	// mv — настоящий (PATH без каталога подделок); с FAKE_ABORT после него senim прерывается.
	"mv": `PATH=${PATH#*:}
mv "$@" && [ -z "${FAKE_ABORT:-}" ]`,
	"docker": `echo "$*" >>"$FAKE_LOG"
case " $* " in
  *" volume inspect "*) [ -n "${FAKE_VOLUME:-}" ] ;;
  *" ps -q "* | *" ps -a -q "*) echo cid ;;
  *"State.Health.Status"*) echo healthy ;;
  *".Config.Image"*) echo senim/web:main ;;
  *"image.revision"*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  *".Id}}"* | *".Image}}"*) echo sha256:0123 ;;
  *" backup now "*)
    while [ "$1" != now ]; do shift; done
    shift
    mkdir -p "$SENIM_DIR/backups/2026-12-21-0300"
    printf '%s\n' "$@" >"$SENIM_DIR/backups/2026-12-21-0300/manifest"
    ;;
esac`,
}

// standDir — каталог стенда для senim.
type standDir struct {
	t    *testing.T
	dir  string
	bin  string
	log  string
	envs []string
}

// newStandDir — каталог с комплектом, stand.vars (обязательные переменные комплекта заполнены) и tls/. files — ещё файлы
// каталога (mode, наборы копий); extraVars дописывается в stand.vars как есть.
func newStandDir(t *testing.T, extraVars string, files map[string]string) *standDir {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("нет sh: гоняет CI")
	}
	d := &standDir{t: t, dir: filepath.Join(t.TempDir(), "senim"), bin: t.TempDir()}
	d.log = filepath.Join(d.bin, "docker.log")
	for name, body := range fakeCommands {
		d.write(filepath.Join(d.bin, name), "#!/bin/sh\n"+body+"\n", 0o700)
	}
	d.write(d.log, "", 0o600)

	var vars strings.Builder
	seen := map[string]bool{"SENIM_DOMAIN": true}
	vars.WriteString("SENIM_DOMAIN=stand.example.kz\n")
	for _, name := range []string{"compose.yaml", "compose.stand.yaml"} {
		text := readText(t, "deploy/vps/"+name)
		d.write(filepath.Join(d.dir, name), text, 0o600)
		for _, m := range regexp.MustCompile(`\$\{([A-Z0-9_]+):\?`).FindAllStringSubmatch(text, -1) {
			if !seen[m[1]] {
				seen[m[1]] = true
				vars.WriteString(m[1] + "=x\n")
			}
		}
	}
	d.write(d.path("stand.vars"), vars.String()+extraVars, 0o600)
	for _, name := range []string{"origin.pem", "origin-key.pem", "origin-pull-ca.pem"} {
		d.write(d.path("tls/"+name), "x", 0o600)
	}
	for name, text := range files {
		d.write(d.path(name), text, 0o600)
	}
	return d
}

func (d *standDir) path(rel string) string { return filepath.Join(d.dir, filepath.FromSlash(rel)) }

func (d *standDir) write(path, text string, mode os.FileMode) {
	d.t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		d.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), mode); err != nil {
		d.t.Fatal(err)
	}
}

func (d *standDir) read(rel string) string {
	d.t.Helper()
	b, err := os.ReadFile(d.path(rel))
	if err != nil {
		d.t.Fatal(err)
	}
	return string(b)
}

func (d *standDir) exists(rel string) bool {
	d.t.Helper()
	_, err := os.Lstat(d.path(rel))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		d.t.Fatal(err)
	}
	return err == nil
}

// run — sh deploy/vps/senim <args>: вывод (stdout и stderr), вызовы docker этого запуска и код выхода.
func (d *standDir) run(args ...string) (out string, docker []string, code int) {
	d.t.Helper()
	if err := os.WriteFile(d.log, nil, 0o600); err != nil {
		d.t.Fatal(err)
	}
	cmd := exec.Command("sh", append([]string{filepath.ToSlash(filepath.Join(root, "deploy/vps/senim"))}, args...)...) //nolint:gosec // G204: свой скрипт
	for _, kv := range os.Environ() {
		// Переменные senim из окружения разработчика важнее stand.vars — в тест не попадают.
		if name, _, _ := strings.Cut(kv, "="); !strings.HasPrefix(name, "SENIM_") && !strings.HasPrefix(name, "COMPOSE_") && !strings.EqualFold(name, "PATH") {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	cmd.Env = append(cmd.Env,
		"PATH="+d.bin+string(os.PathListSeparator)+os.Getenv("PATH"),
		"SENIM_DIR="+filepath.ToSlash(d.dir),
		"FAKE_LOG="+filepath.ToSlash(d.log))
	cmd.Env = append(cmd.Env, d.envs...)
	b, err := cmd.CombinedOutput()
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		d.t.Fatal(err)
	}
	log, err := os.ReadFile(d.log)
	if err != nil {
		d.t.Fatal(err)
	}
	return string(b), strings.FieldsFunc(string(log), func(r rune) bool { return r == '\n' }), cmd.ProcessState.ExitCode()
}

func (d *standDir) mustRun(args ...string) (out string, docker []string) {
	d.t.Helper()
	out, docker, code := d.run(args...)
	if code != 0 {
		d.t.Fatalf("senim %v: код %d\n%s", args, code, out)
	}
	return out, docker
}

// mustRefuse — senim отказал с текстом want и docker не звал.
func (d *standDir) mustRefuse(want string, args ...string) {
	d.t.Helper()
	out, docker, code := d.run(args...)
	if code != 1 || !strings.Contains(out, want) {
		d.t.Errorf("senim %v: код %d, ожидался отказ «%s»\n%s", args, code, want, out)
	}
	if len(docker) > 0 {
		d.t.Errorf("senim %v: отказ после вызова docker: %q", args, docker)
	}
}

const (
	standLine = "SENIM_MODE=stand\n"
	prodLine  = "SENIM_MODE=prod\n"
	oldSet    = "backups/2026-12-20-0300/manifest"
)

// everyCommand — команды, которые работают с каталогом стенда: все, кроме install, init и справки.
var everyCommand = [][]string{{"up"}, {"reseed"}, {"memo"}, {"backup"}, {"restore", "2026-12-20-0300"}, {"logs"}, {"down"}}

func TestSenimMode(t *testing.T) {
	t.Run("mode mismatch refuses", func(t *testing.T) {
		t.Run("every command", func(t *testing.T) {
			t.Parallel()
			d := newStandDir(t, prodLine, map[string]string{"mode": "stand\n", oldSet: "tag=main\n"})
			for _, args := range everyCommand {
				d.mustRefuse("режим stand.vars не совпадает с режимом каталога", args...)
			}
		})
		// want — действие, которое называет отказ.
		for name, c := range map[string]struct{ vars, mode, want string }{
			"mode prod, SENIM_MODE stand":          {standLine, "prod\n", "stand.vars строку на SENIM_MODE=prod"},
			"mode stand, SENIM_MODE prod":          {prodLine, "stand\n", "stand.vars строку на SENIM_MODE=stand"},
			"mode stand, SENIM_MODE test":          {"SENIM_MODE=test\n", "stand\n", "stand.vars строку на SENIM_MODE=stand"},
			"mode prod, нет SENIM_MODE":            {"", "prod\n", "допишите строку SENIM_MODE=prod"},
			"нет mode, SENIM_MODE prod":            {prodLine, "", "создайте файл mode со строкой prod"},
			"нет mode, SENIM_MODE пуст":            {"SENIM_MODE=\n", "", "у стенда — SENIM_MODE=stand"},
			"mode test, SENIM_MODE test":           {"SENIM_MODE=test\n", "test\n", "неизвестный режим каталога «test»"},
			"mode test, нет SENIM_MODE":            {"", "test\n", "неизвестный режим каталога «test»"},
			"mode — пустой файл, нет в stand.vars": {"", "\n", "неизвестный режим каталога «»"},
		} {
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				files := map[string]string{}
				if c.mode != "" {
					files["mode"] = c.mode
				}
				d := newStandDir(t, c.vars, files)
				before := d.read("stand.vars")
				d.mustRefuse(c.want, "logs")
				if d.read("stand.vars") != before || d.exists("mode") != (c.mode != "") {
					t.Error("отказ изменил каталог")
				}
			})
		}
	})

	t.Run("environment does not change mode", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
		d.envs = []string{"SENIM_MODE=prod", "MODE=prod"}
		_, docker := d.mustRun("down")
		assertStandPair(t, docker)
	})

	t.Run("prod without compose.prod.yaml refuses", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, prodLine, map[string]string{"mode": "prod\n"})
		d.mustRefuse("compose.prod.yaml", "up")
	})

	t.Run("old dir becomes stand", func(t *testing.T) {
		for _, args := range everyCommand {
			t.Run(args[0], func(t *testing.T) {
				t.Parallel()
				// Последняя строка stand.vars — без перевода строки (правка в редакторе): SENIM_MODE не приклеивается к ней.
				d := newStandDir(t, "CRON_SCHEDULE=*/10 * * * *", map[string]string{oldSet: "tag=main\n"})
				d.envs = []string{"SENIM_CONFIRM=stand.example.kz"}
				before := d.read("stand.vars")
				out, docker := d.mustRun(args...)
				if !strings.Contains(out, "режим stand") {
					t.Errorf("нет сообщения о записи режима:\n%s", out)
				}
				if got := d.read("mode"); got != "stand\n" {
					t.Errorf("mode = %q", got)
				}
				if got, want := d.read("stand.vars"), before+"\n"+standLine; got != want {
					t.Errorf("stand.vars:\n%s\nожидалось\n%s", got, want)
				}
				assertStandPair(t, docker)

				// Второй раз каталог не меняется.
				vars := d.read("stand.vars")
				if out, _ := d.mustRun(args...); strings.Contains(out, "записан режим") {
					t.Errorf("режим записан второй раз:\n%s", out)
				}
				if d.read("stand.vars") != vars {
					t.Error("stand.vars изменился при повторном запуске")
				}
			})
		}
	})

	// Половинчатая пометка: возвращена копия stand.vars, сделанная до режимов, или пропал файл mode. Это стенд.
	t.Run("half marked stand is completed", func(t *testing.T) {
		for name, c := range map[string]struct{ vars, mode, added string }{
			"mode stand, нет SENIM_MODE": {"", "stand\n", standLine},
			"нет mode, SENIM_MODE stand": {standLine, "", ""},
		} {
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				files := map[string]string{}
				if c.mode != "" {
					files["mode"] = c.mode
				}
				d := newStandDir(t, c.vars, files)
				before := d.read("stand.vars")
				out, docker := d.mustRun("logs")
				if strings.Count(out, "\n") != 1 || !strings.Contains(out, "записан режим stand") {
					t.Errorf("ожидалась одна строка о записи режима:\n%s", out)
				}
				if d.read("mode") != "stand\n" || d.read("stand.vars") != before+c.added {
					t.Errorf("mode = %q, stand.vars:\n%s", d.read("mode"), d.read("stand.vars"))
				}
				assertStandPair(t, docker)
			})
		}
	})

	t.Run("interrupted marking is completed by next command", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, "", nil)
		before := d.read("stand.vars")
		d.envs = []string{"FAKE_ABORT=1"}
		if out, docker, code := d.run("logs"); code == 0 || len(docker) > 0 {
			t.Fatalf("прерванный запуск: код %d, docker %q\n%s", code, docker, out)
		}
		if d.read("mode") != "stand\n" || d.read("stand.vars") != before {
			t.Fatal("обрыв — между записью mode и строкой SENIM_MODE")
		}
		d.envs = nil
		d.mustRun("logs")
		if got := d.read("stand.vars"); got != before+standLine {
			t.Errorf("stand.vars:\n%s", got)
		}
	})

	t.Run("install and init skip mode check", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, prodLine, map[string]string{"mode": "stand\n"})
		before := d.read("stand.vars")
		d.mustRun("install")
		d.mustRun("init", "stand.example.kz")
		if out, _, code := d.run(); code != 2 || !strings.Contains(out, "senim install") {
			t.Errorf("справка: код %d\n%s", code, out)
		}
		if d.read("stand.vars") != before || d.read("mode") != "stand\n" {
			t.Error("install или init изменили режим")
		}

		old := newStandDir(t, "", nil)
		old.mustRun("install")
		if old.exists("mode") || strings.Contains(old.read("stand.vars"), "SENIM_MODE") {
			t.Error("install записал режим")
		}
	})

	t.Run("required vars of both files", func(t *testing.T) {
		t.Parallel()
		for _, key := range []string{"POSTGRES_PASSWORD", "STAND_ADMIN_TOTP_SECRET"} {
			d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
			vars := strings.Replace(d.read("stand.vars"), "\n"+key+"=x\n", "\n", 1)
			d.write(d.path("stand.vars"), vars, 0o600)
			d.mustRefuse("нет: "+key+" — комплект новее stand.vars", "logs")
		}
	})
}

// Обновление живого стенда: каталог без режима, данные есть — копия, pull с сидом, сервисы, сид; всё — парой стенда.
func TestSenimUpUsesStandPair(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, "", nil)
	d.envs = []string{"FAKE_VOLUME=1"}
	out, docker := d.mustRun("up")
	assertStandPair(t, docker)
	calls := strings.Join(docker, "\n")
	for _, want := range []string{
		"stand.vars --profile seed pull",
		"stand.vars up -d --wait --remove-orphans",
		"stand.vars --profile seed run --rm --no-deps -T stand",
	} {
		if !strings.Contains(calls, want) {
			t.Errorf("нет вызова docker compose … %s:\n%s", want, calls)
		}
	}
	if !strings.Contains(out, "откат: SENIM_TAG=sha-0123456 senim restore 2026-12-21-0300") {
		t.Errorf("нет строки отката:\n%s", out)
	}
}

func TestSenimBackupMode(t *testing.T) {
	newDir := func(t *testing.T, manifest string) *standDir {
		return newStandDir(t, standLine, map[string]string{"mode": "stand\n", oldSet: manifest})
	}

	t.Run("backup writes mode to manifest", func(t *testing.T) {
		t.Parallel()
		d := newDir(t, "tag=main\n")
		d.mustRun("backup")
		lines := strings.Split(d.read("backups/2026-12-21-0300/manifest"), "\n")
		if lines[0] != "tag=main" || lines[1] != "mode=stand" {
			t.Errorf("манифест: %q", lines)
		}
	})

	t.Run("restore refuses other mode", func(t *testing.T) {
		t.Parallel()
		d := newDir(t, "tag=main\nmode=prod\n")
		d.mustRefuse("набор 2026-12-20-0300 — режима prod, каталог — stand", "restore", "2026-12-20-0300")
	})

	for name, manifest := range map[string]string{
		"restore of set without mode in stand dir is allowed": "tag=main\n",
		"restore of stand set in stand dir is allowed":        "tag=main\nmode=stand\n",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := newDir(t, manifest)
			_, docker := d.mustRun("restore", "2026-12-20-0300")
			assertStandPair(t, docker)
			if calls := strings.Join(docker, "\n"); !strings.Contains(calls, "backup restore 2026-12-20-0300") {
				t.Errorf("restore не вызван:\n%s", calls)
			}
		})
	}

	t.Run("restore of set without mode in prod dir refuses", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, prodLine, map[string]string{"mode": "prod\n", "compose.prod.yaml": "services: {}\n", oldSet: "tag=main\n"})
		d.mustRefuse("набор 2026-12-20-0300 — режима stand, каталог — prod", "restore", "2026-12-20-0300")
	})
}

// install кладёт compose.yaml последним, senim — перед ним, остальное (и compose.stand.yaml) — раньше: прерванный install не
// оставляет прежний senim с новым compose.yaml, а новый senim — без compose.stand.yaml.
func TestInstallOrder(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("нет sh: гоняет CI")
	}
	tmp := filepath.ToSlash(t.TempDir())
	d := &standDir{t: t, dir: tmp + "/out"}
	bundle := []string{"backup-entrypoint.sh", "compose.stand.yaml", "compose.yaml", "envoy/edge.yaml", "postgres-entrypoint.sh", "senim"}
	for _, name := range bundle {
		d.write(tmp+"/bundle/"+name, readText(t, "deploy/vps/"+name), 0o600)
		d.write(d.path(name), "прежняя версия\n", 0o600)
	}
	d.write(tmp+"/bundle/stand.vars", "чужой", 0o600)
	d.write(d.path("stand.vars"), "свой", 0o600)
	script := readText(t, "deploy/vps/tools-entrypoint.sh")
	for from, to := range map[string]string{"\nOUT=/out\n": "\nOUT=" + d.dir + "\n", "\nBUNDLE=/bundle\n": "\nBUNDLE=" + tmp + "/bundle\n"} {
		if strings.Count(script, from) != 1 {
			t.Fatalf("tools-entrypoint.sh: нет строки %q", from)
		}
		script = strings.Replace(script, from, to, 1)
	}
	d.write(tmp+"/entrypoint.sh", script, 0o600)
	install := func() []string {
		out, err := exec.Command("sh", tmp+"/entrypoint.sh", "install").CombinedOutput() //nolint:gosec // G204: свой скрипт
		if err != nil {
			t.Fatalf("install: %v\n%s", err, out)
		}
		return regexp.MustCompile(`(?m)^tools: install — (\S+)$`).FindAllString(string(out), -1)
	}

	got := install()
	if n := len(got); n != len(bundle) || got[n-2] != "tools: install — senim" || got[n-1] != "tools: install — compose.yaml" {
		t.Errorf("порядок: %q — последними нужны senim и compose.yaml, всего файлов %d", got, len(bundle))
	}
	for _, name := range bundle {
		if d.read(name) != readText(t, "deploy/vps/"+name) {
			t.Errorf("%s не обновлён", name)
		}
	}
	if d.read("stand.vars") != "свой" {
		t.Error("install заменил stand.vars")
	}
	if again := install(); len(again) != 0 {
		t.Errorf("повторный install заменил неизменившиеся файлы: %q", again)
	}
}

// assertStandPair — каждый docker compose запущен с парой compose.yaml и compose.stand.yaml, в этом порядке.
func assertStandPair(t *testing.T, docker []string) {
	t.Helper()
	pair := regexp.MustCompile(`^compose -p senim --project-directory (\S+) -f (\S+)/compose\.yaml -f (\S+)/compose\.stand\.yaml --env-file (\S+)/stand\.vars `)
	seen := false
	for _, call := range docker {
		if !strings.HasPrefix(call, "compose ") {
			continue
		}
		seen = true
		m := pair.FindStringSubmatch(call)
		if m == nil || m[1] != m[2] || m[1] != m[3] || m[1] != m[4] {
			t.Errorf("docker compose не парой стенда: %s", call)
		}
	}
	if !seen {
		t.Errorf("docker compose не вызван: %q", docker)
	}
}
