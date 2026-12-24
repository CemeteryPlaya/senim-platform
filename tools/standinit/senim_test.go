package main

import (
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// Команда senim (deploy/vps/senim) с поддельными docker, id, uname, chown, chmod и curl: режим каталога и пара файлов compose.
// Настоящие init и up гоняет deploy/vps/smoke.sh (задача CI vps-smoke).

// fakeCommands — команды, которые senim зовёт из PATH. docker пишет аргументы строкой в $FAKE_LOG; «backup now» кладёт
// набор с манифестом, как backup-entrypoint.sh. Есть только том $FAKE_VOLUME (например, pg-data); в pg-data — кластер,
// при $FAKE_PG_DATA=empty он пуст, при fail не читается. identity не запущен и
// отказывает разовой команде при $FAKE_IDENTITY=down и fail; Docker не отвечает на volume ls при $FAKE_DOCKER=down; $FAKE_ON_PULL —
// команда, которая выполняется во время pull, $FAKE_ON_RESTORE и $FAKE_ON_UP — во время restore и up всех сервисов. chown, chmod и docker пишут аргументы в $FAKE_PERMS — в порядке вызовов.
var fakeCommands = map[string]string{
	"id":    `echo 0`,
	"uname": `echo Linux`,
	"chown": `echo "chown $*" >>"$FAKE_PERMS"`,
	"chmod": `echo "chmod $*" >>"$FAKE_PERMS"
PATH=${PATH#*:}
chmod "$@"`,
	"curl": `exit 1`,
	// mv — настоящий (PATH без каталога подделок); с FAKE_ABORT после него senim прерывается.
	"mv": `PATH=${PATH#*:}
mv "$@" && [ -z "${FAKE_ABORT:-}" ]`,
	"docker": `echo "$*" >>"$FAKE_LOG"
echo "docker $*" >>"$FAKE_PERMS"
case " $* " in
  *" volume ls "*) [ "${FAKE_DOCKER:-}" != down ] && echo "other_pg-data${FAKE_VOLUME:+
senim_$FAKE_VOLUME}" ;;
  *" pull "*) eval "${FAKE_ON_PULL:-:}" ;;
  *" backup restore "*) eval "${FAKE_ON_RESTORE:-:}" ;;
  *" up -d --wait --remove-orphans "*) eval "${FAKE_ON_UP:-:}" ;;
  *" volume inspect "*) [ -n "${FAKE_VOLUME:-}" ] && [ "$3" = "senim_$FAKE_VOLUME" ] ;;
  *" --entrypoint ls postgres "*)
    case "${FAKE_PG_DATA:-}" in
      empty) ;;
      fail) exit 1 ;;
      *) echo PG_VERSION ;;
    esac
    ;;
  *" ps -q identity "*) [ "${FAKE_IDENTITY:-}" = down ] || echo cid ;;
  *" grant-admin "* | *" grant-operator "* | *" sms-check "*) [ "${FAKE_IDENTITY:-}" != fail ] ;;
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

// standDir — каталог стенда для senim; stdin — стандартный ввод senim (пусто — конец файла).
type standDir struct {
	t     *testing.T
	dir   string
	bin   string
	log   string
	perms string
	envs  []string
	stdin string
	// script — изменённая копия senim; пусто — deploy/vps/senim.
	script string
}

// newStandDir — каталог с комплектом стенда без метки режима: SENIM_MODE и mode тест дописывает сам.
func newStandDir(t *testing.T, extraVars string, files map[string]string) *standDir {
	t.Helper()
	return newDir(t, "stand", extraVars, files)
}

// Поддельные файлы SIGEX: senim проверяет только, что они есть и не пусты.
const (
	sigexCert = "secrets/sigex/client-cert.crt"
	sigexKey  = "secrets/sigex/client-key.pem"
)

// newProdDir — боевой каталог, готовый к senim up: обе половины метки, данные владельца, поддельные файлы SIGEX. files
// накладываются поверх; пустая строка — пустой файл.
func newProdDir(t *testing.T, files map[string]string) *standDir {
	t.Helper()
	all := map[string]string{"mode": "prod\n", sigexCert: "подделка", sigexKey: "подделка"}
	maps.Copy(all, files)
	vars := prodLine
	for _, key := range ownerKeys {
		vars += key + "=value-of-" + key + "\n"
	}
	return newDir(t, "prod", vars, all)
}

// newDir — каталог с compose.yaml и compose.<mode>.yaml, stand.vars (обязательные переменные пары заполнены), tls/ и
// последние файлы init. files — ещё файлы каталога (mode, наборы копий); extraVars дописывается в stand.vars как есть.
func newDir(t *testing.T, mode, extraVars string, files map[string]string) *standDir {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("нет sh: гоняет CI")
	}
	d := &standDir{t: t, dir: filepath.Join(t.TempDir(), "senim"), bin: t.TempDir()}
	d.log = filepath.Join(d.bin, "docker.log")
	for name, body := range fakeCommands {
		d.write(filepath.Join(d.bin, name), "#!/bin/sh\n"+body+"\n", 0o700)
	}
	d.perms = filepath.Join(d.bin, "perms.log")
	d.write(d.log, "", 0o600)

	var vars strings.Builder
	seen := map[string]bool{"SENIM_DOMAIN": true}
	vars.WriteString("SENIM_DOMAIN=stand.example.kz\n")
	for _, name := range []string{"compose.yaml", "compose." + mode + ".yaml"} {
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
	d.write(d.path(lastInitFile), "x", 0o600)
	d.write(d.path(rolesFile), "x", 0o600)
	for name, text := range files {
		d.write(d.path(name), text, 0o600)
	}
	return d
}

// lastInitFile — файл, который init пишет последним: по нему senim узнаёт, что init завершён.
const lastInitFile = "nats/nats.conf"

// rolesFile — предпоследний файл init: он есть — кроме nats.conf, init сделал всё.
const rolesFile = "postgres/init/00-roles.sql"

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

func (d *standDir) remove(rels ...string) {
	d.t.Helper()
	for _, rel := range rels {
		if err := os.Remove(d.path(rel)); err != nil {
			d.t.Fatal(err)
		}
	}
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
	d.write(d.log, "", 0o600)
	d.write(d.perms, "", 0o600)
	script := d.script
	if script == "" {
		script = filepath.ToSlash(filepath.Join(root, "deploy/vps/senim"))
	}
	cmd := exec.Command("sh", append([]string{script}, args...)...) //nolint:gosec // G204: свой скрипт
	for _, kv := range os.Environ() {
		// Переменные senim из окружения разработчика важнее stand.vars — в тест не попадают.
		if name, _, _ := strings.Cut(kv, "="); !strings.HasPrefix(name, "SENIM_") && !strings.HasPrefix(name, "COMPOSE_") && !strings.EqualFold(name, "PATH") {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	cmd.Env = append(cmd.Env,
		"PATH="+d.bin+string(os.PathListSeparator)+os.Getenv("PATH"),
		"SENIM_DIR="+filepath.ToSlash(d.dir),
		"FAKE_LOG="+filepath.ToSlash(d.log),
		"FAKE_PERMS="+filepath.ToSlash(d.perms))
	cmd.Env = append(cmd.Env, d.envs...)
	cmd.Stdin = strings.NewReader(d.stdin)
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
		d.mustRefuse("compose.prod.yaml", "init", "--prod", "arna.example.kz")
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
	d.envs = []string{"FAKE_VOLUME=pg-data"}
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

// Том базы без данных создаёт senim sms-check до первого up: копировать в нём нечего, и откатываться некуда. Том, который не
// прочитался, пустым не считается — иначе обновление прошло бы без копии.
func TestSenimUpEmptyVolume(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, "", nil)
	d.envs = []string{"FAKE_VOLUME=pg-data", "FAKE_PG_DATA=empty"}
	out, docker := d.mustRun("up")
	if strings.Contains(out, "откат") || strings.Contains(strings.Join(docker, "\n"), "backup now") || d.exists("backups/2026-12-21-0300") {
		t.Errorf("копия пустого тома: docker %q\n%s", docker, out)
	}

	d.envs = []string{"FAKE_VOLUME=pg-data", "FAKE_PG_DATA=fail"}
	out, docker, code := d.run("up")
	if calls := strings.Join(docker, "\n"); code != 1 || !strings.Contains(out, "том senim_pg-data не прочитан") || strings.Contains(calls, " pull") || strings.Contains(calls, " up ") {
		t.Errorf("том не прочитан: код %d, docker %q\n%s", code, docker, out)
	}
}

func TestSenimBackupMode(t *testing.T) {
	standWithSet := func(t *testing.T, manifest string) *standDir {
		return newStandDir(t, standLine, map[string]string{"mode": "stand\n", oldSet: manifest})
	}

	t.Run("backup writes mode to manifest", func(t *testing.T) {
		t.Parallel()
		d := standWithSet(t, "tag=main\n")
		d.mustRun("backup")
		lines := strings.Split(d.read("backups/2026-12-21-0300/manifest"), "\n")
		if lines[0] != "tag=main" || lines[1] != "mode=stand" {
			t.Errorf("манифест: %q", lines)
		}
	})

	t.Run("restore refuses other mode", func(t *testing.T) {
		t.Parallel()
		d := standWithSet(t, "tag=main\nmode=prod\n")
		d.mustRefuse("набор 2026-12-20-0300 — режима prod, каталог — stand", "restore", "2026-12-20-0300")
	})

	for name, manifest := range map[string]string{
		"restore of set without mode in stand dir is allowed": "tag=main\n",
		"restore of stand set in stand dir is allowed":        "tag=main\nmode=stand\n",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := standWithSet(t, manifest)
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

	// Ночной набор: манифест пишет настоящий backup-entrypoint.sh строкой crontab, без окружения контейнера.
	t.Run("nightly set carries mode of its dir", func(t *testing.T) {
		t.Parallel()
		prodSet, standSet := nightlyManifest(t, "prod"), nightlyManifest(t, "stand")
		if strings.Count(prodSet, "\nmode=prod\n") != 1 || strings.Count(prodSet, "mode=") != 1 {
			t.Errorf("манифест ночного набора prod:\n%s", prodSet)
		}
		if strings.Contains(standSet, "mode=") || !strings.Contains(standSet, "\ntag=main\n") {
			t.Errorf("манифест ночного набора стенда изменился:\n%s", standSet)
		}

		stand := standWithSet(t, prodSet)
		stand.mustRefuse("режима prod, каталог — stand", "restore", "2026-12-20-0300")
		prod := newProdDir(t, map[string]string{oldSet: standSet})
		prod.mustRefuse("режима stand, каталог — prod", "restore", "2026-12-20-0300")

		prod.write(prod.path(oldSet), prodSet, 0o600)
		_, docker := prod.mustRun("restore", "2026-12-20-0300")
		assertPair(t, "prod", docker)
		if !strings.Contains(strings.Join(docker, "\n"), "backup restore 2026-12-20-0300") {
			t.Errorf("restore не вызван: %q", docker)
		}
		stand.write(stand.path(oldSet), standSet, 0o600)
		stand.mustRun("restore", "2026-12-20-0300")
	})
}

// nightlyManifest запускает backup-entrypoint.sh cron с окружением сервиса backup режима mode (из файлов compose), затем
// строку его crontab с пустым окружением, как crond, — и отдаёт manifest набора. pg_dump, tar и crond — поддельные.
func nightlyManifest(t *testing.T, mode string) string {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("нет sh: гоняет CI")
	}
	tmp := filepath.ToSlash(t.TempDir())
	d := &standDir{t: t, dir: tmp}
	for name, body := range map[string]string{
		"crond":   "exit 0",
		"pg_dump": `while [ "$1" != -f ]; do shift; done; echo dump >"$2"`,
		"tar":     `echo files >"$2"`,
	} {
		d.write(d.path("bin/"+name), "#!/bin/sh\n"+body+"\n", 0o700)
	}
	d.write(d.path("backups/keep"), "", 0o600)
	d.write(d.path("backup.sh"), replaceLines(t, "deploy/vps/backup-entrypoint.sh", map[string]string{
		"BACKUPS=/backups":                           "BACKUPS=" + tmp + "/backups",
		"CRONTAB=/etc/crontabs/root":                 "CRONTAB=" + tmp + "/crontab",
		"SELF=/usr/local/bin/senim-backup.sh":        "SELF=" + tmp + "/backup.sh",
		"export PGPASSFILE=/run/senim-backup.pgpass": "export PGPASSFILE=" + tmp + "/pgpass",
	}), 0o600)

	path := "PATH=" + d.path("bin") + string(os.PathListSeparator) + os.Getenv("PATH")
	cron := exec.Command("sh", tmp+"/backup.sh", "cron") //nolint:gosec // G204: свой скрипт
	cron.Env = []string{path}
	env := readBundle(t, mode)["backup"].(yamlMap)["environment"].(yamlMap)
	// Значения ${…} — из stand.vars; TZ без файла зоны: скрипт не трогает /etc/localtime машины.
	given := map[string]string{"TZ": "Test/Zone", "SENIM_TAG": "main", "WEB_DB_PASSWORD": "aa11", "IDENTITY_OWNER_PASSWORD": "bb22"}
	for key, v := range env {
		value, ok := given[key]
		if !ok {
			value = fmt.Sprint(v)
		}
		cron.Env = append(cron.Env, key+"="+value)
	}
	if out, err := cron.CombinedOutput(); err != nil {
		t.Fatalf("backup cron: %v\n%s", err, out)
	}
	fields := strings.SplitN(strings.TrimSpace(d.read("crontab")), " ", 6)
	job := strings.TrimSuffix(fields[len(fields)-1], " >/proc/1/fd/1 2>&1")
	night := exec.Command("sh", "-c", job) //nolint:gosec // G204: строка crontab своего скрипта
	night.Env = []string{path}
	if out, err := night.CombinedOutput(); err != nil {
		t.Fatalf("задание crontab: %v\n%s", err, out)
	}
	sets, err := filepath.Glob(filepath.Join(tmp, "backups", "2*", "manifest"))
	if err != nil || len(sets) != 1 {
		t.Fatalf("наборов — %d, нужен один: %v", len(sets), err)
	}
	return readFile(t, sets[0])
}

// replaceLines — текст скрипта репозитория, в котором строки from заменены на to; каждая встречается ровно один раз.
func replaceLines(t *testing.T, rel string, lines map[string]string) string {
	t.Helper()
	script := readText(t, rel)
	for from, to := range lines {
		if strings.Count(script, "\n"+from+"\n") != 1 {
			t.Fatalf("%s: нет одной строки %q", rel, from)
		}
		script = strings.Replace(script, "\n"+from+"\n", "\n"+to+"\n", 1)
	}
	return script
}

func TestSenimProd(t *testing.T) {
	const phone = "+77001234567"

	t.Run("prod up skips seed", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		d.envs = []string{"FAKE_VOLUME=pg-data"}
		out, docker := d.mustRun("up")
		assertPair(t, "prod", docker)
		calls := strings.Join(docker, "\n")
		for _, want := range []string{"stand.vars pull", "stand.vars up -d --wait --remove-orphans"} {
			if !strings.Contains(calls, want) {
				t.Errorf("нет вызова docker compose … %s:\n%s", want, calls)
			}
		}
		for _, call := range docker {
			if strings.HasPrefix(call, "compose ") && (strings.Contains(call, "--profile") || strings.HasSuffix(call, " stand")) {
				t.Errorf("сид в боевом режиме: %s", call)
			}
		}
		if !strings.Contains(d.read("backups/2026-12-21-0300/manifest"), "\nmode=prod\n") {
			t.Error("набор перед обновлением — без mode=prod")
		}
		if !strings.Contains(out, "https://stand.example.kz") {
			t.Errorf("нет адреса:\n%s", out)
		}
	})

	t.Run("prod up names empty owner keys", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		vars := d.read("stand.vars")
		for _, key := range requiredOwnerKeys {
			// Пусто для compose — и пробелы, и пустые кавычки, и комментарий вместо значения.
			for _, value := range []string{key + "=\n", key + "= \n", key + "=\"\"\n", key + "= # позже\n", ""} {
				if key != requiredOwnerKeys[0] && value != key+"=\n" {
					continue
				}
				d.write(d.path("stand.vars"), strings.Replace(vars, key+"=value-of-"+key+"\n", value, 1), 0o600)
				d.mustRefuse("в stand.vars пусто: "+key+" — ", "up")
			}
		}
		d.write(d.path("stand.vars"), strings.Replace(vars, "=value-of-SMSC_API_KEY\n", "=\n", 1), 0o600)
		d.mustRefuse("в stand.vars пусто: SMSC_API_KEY — ключ API SMSC.kz", "up")
		if out, _, _ := d.run("up"); strings.Contains(out, "value-of-") {
			t.Errorf("в выводе — значения из stand.vars:\n%s", out)
		}
	})

	t.Run("empty owner key in environment refuses", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		// Пустую переменную окружения docker compose предпочёл бы строке stand.vars.
		d.envs = []string{"SMSC_API_KEY="}
		d.mustRefuse("пусто: SMSC_API_KEY", "up")
	})

	// Без имени отправителя SMSC.kz подставит имя по умолчанию: сайт работает, владельцу — предупреждение.
	t.Run("empty sender name only warns", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, map[string]string{oldSet: "tag=main\nmode=prod\n"})
		if out, _ := d.mustRun("up"); strings.Contains(out, "SMSC_SENDER") {
			t.Errorf("имя задано, а senim о нём пишет:\n%s", out)
		}
		d.write(d.path("stand.vars"), strings.Replace(d.read("stand.vars"), "=value-of-SMSC_SENDER\n", "=\n", 1), 0o600)
		for _, args := range [][]string{{"up"}, {"restore", "2026-12-20-0300"}} {
			if out, _ := d.mustRun(args...); !strings.Contains(out, "предупреждение: SMSC_SENDER пуст") {
				t.Errorf("senim %v: нет предупреждения об имени отправителя:\n%s", args, out)
			}
		}
	})

	// Каталог, созданный до SMSC.kz: строки прежнего шлюза не мешают, новых переменных compose не требует — не хватает ключа.
	t.Run("old stand.vars needs only the key", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		vars := d.read("stand.vars")
		for _, key := range []string{"SMSC_API_KEY", "SMSC_SENDER"} {
			vars = strings.Replace(vars, key+"=value-of-"+key+"\n", "", 1)
		}
		vars += "SMS_HTTP_URL=\nSMS_HTTP_TOKEN=\nSMS_SENDER=\nIDENTITY_OTP_PROVIDER=\n"
		d.write(d.path("stand.vars"), vars, 0o600)
		d.mustRun("logs")
		d.mustRefuse("в stand.vars пусто: SMSC_API_KEY — ", "up")
		if out, _, _ := d.run("up"); strings.Count(out, "в stand.vars пусто: ") != 1 {
			t.Errorf("не хватает только ключа:\n%s", out)
		}
		d.write(d.path("stand.vars"), vars+"SMSC_API_KEY=x\n", 0o600)
		d.mustRun("up")
	})

	t.Run("prod up lists every problem", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, map[string]string{sigexCert: "", "tls/origin.pem": ""})
		vars := d.read("stand.vars")
		for _, key := range ownerKeys {
			vars = strings.Replace(vars, key+"=value-of-"+key, key+"=", 1)
		}
		d.write(d.path("stand.vars"), vars, 0o600)
		d.mustRefuse("client-cert.crt", "up")
		out, _, _ := d.run("up")
		// Четыре ключа (имя отправителя — предупреждение), сертификат SIGEX, сертификат Cloudflare — по строке на проблему.
		if n := strings.Count(out, "senim: в stand.vars пусто: ") + strings.Count(out, "senim: нет "); n != 6 {
			t.Errorf("проблем названо %d, ожидалось 6:\n%s", n, out)
		}
	})

	t.Run("prod up needs sigex files", func(t *testing.T) {
		t.Parallel()
		for _, name := range []string{sigexCert, sigexKey} {
			d := newProdDir(t, map[string]string{name: ""})
			d.mustRefuse(name, "up")
			if err := os.Remove(d.path(name)); err != nil {
				t.Fatal(err)
			}
			d.mustRefuse(name, "up")
		}
	})

	t.Run("up sets sigex perms", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		d.mustRun("up")
		perms := strings.ReplaceAll(readFile(t, d.perms), filepath.ToSlash(d.dir)+"/", "")
		for _, want := range []string{
			"chown root:1000 secrets/sigex", "chmod 0750 secrets/sigex",
			"chown root:1000 " + sigexCert, "chmod 0640 " + sigexCert,
			"chown root:1000 " + sigexKey, "chmod 0640 " + sigexKey,
			"chown root:101 tls", "chmod 0750 tls", "chown root:101 tls/origin-key.pem", "chmod 0640 tls/origin-key.pem",
		} {
			if !slices.Contains(strings.Split(perms, "\n"), want) {
				t.Errorf("нет %q:\n%s", want, perms)
			}
		}

		stand := newStandDir(t, "", nil)
		stand.mustRun("up")
		if strings.Contains(readFile(t, stand.perms), "/secrets") {
			t.Error("стенд трогает secrets/sigex")
		}
	})

	t.Run("prod reseed and memo refuse", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		d.envs = []string{"SENIM_CONFIRM=stand.example.kz"}
		d.mustRefuse("в боевом режиме сида нет", "reseed")
		d.mustRefuse("в боевом режиме сида нет", "memo")
	})

	t.Run("other commands use prod pair", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		for _, cmd := range []string{"backup", "logs", "down"} {
			_, docker := d.mustRun(cmd)
			assertPair(t, "prod", docker)
		}
	})

	// restore проверяет то же, что up, до замены баз, а права файлов ставит перед последним up: иначе web после него не
	// поднимется, а данные уже другие.
	t.Run("prod restore checks files first", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, map[string]string{oldSet: "tag=main\nmode=prod\n", sigexKey: ""})
		restore := []string{"restore", "2026-12-20-0300"}
		d.mustRefuse(sigexKey, restore...)
		d.write(d.path(sigexKey), "подделка", 0o600)
		vars := d.read("stand.vars")
		d.write(d.path("stand.vars"), strings.Replace(vars, "=value-of-SMSC_API_KEY\n", "=\n", 1), 0o600)
		d.mustRefuse("пусто: SMSC_API_KEY", restore...)

		d.write(d.path("stand.vars"), vars, 0o600)
		d.mustRun(restore...)
		calls := strings.Split(strings.ReplaceAll(readFile(t, d.perms), filepath.ToSlash(d.dir)+"/", ""), "\n")
		index := func(suffix string) int {
			return slices.IndexFunc(calls, func(s string) bool { return strings.HasSuffix(s, suffix) })
		}
		data, up := index(" backup restore 2026-12-20-0300"), index(" up -d --wait --remove-orphans")
		for _, want := range []string{"chown root:1000 " + sigexKey, "chmod 0640 " + sigexKey, "chmod 0640 tls/origin-key.pem"} {
			if i := index(want); data < 0 || i < data || i > up {
				t.Errorf("%q — вызов %d, нужен между restore (%d) и up (%d):\n%s", want, i, data, up, strings.Join(calls, "\n"))
			}
		}
	})

	// Стенд с настоящими SMS: без ключа identity не стартует, поэтому отказ — до первого вызова docker, а у restore — до
	// замены баз. Значения читаются, как у docker compose: окружение (и пустое) важнее файла, кавычки и комментарии сняты.
	t.Run("stand with smsc needs key", func(t *testing.T) {
		const (
			key     = "c2VjcmV0"
			noKey   = "SMSC_API_KEY пуст"
			unknown = "IDENTITY_OTP_PROVIDER — не mock и не smsc"
		)
		for name, c := range map[string]struct {
			vars string
			envs []string
			want string // отказ; пусто — команда проходит
		}{
			"старый stand.vars":            {"", nil, ""},
			"как пишет init":               {"IDENTITY_OTP_PROVIDER=mock\nSMSC_API_KEY=\nSMSC_SENDER=\n", nil, ""},
			"провайдер пуст":               {"IDENTITY_OTP_PROVIDER=\n", nil, ""},
			"провайдер пуст в окружении":   {"IDENTITY_OTP_PROVIDER=smsc\n", []string{"IDENTITY_OTP_PROVIDER="}, ""},
			"smsc и ключ":                  {"IDENTITY_OTP_PROVIDER=smsc\nSMSC_API_KEY=" + key + "\n", nil, ""},
			"smsc без строки ключа":        {"IDENTITY_OTP_PROVIDER=smsc\n", nil, noKey},
			"smsc, вместо ключа кавычки":   {"IDENTITY_OTP_PROVIDER=\"smsc\"\nSMSC_API_KEY=\"\"\n", nil, noKey},
			"smsc, вместо ключа заметка":   {"IDENTITY_OTP_PROVIDER=smsc # SMS\nSMSC_API_KEY= # позже\n", nil, noKey},
			"smsc, ключ пуст в окружении":  {"IDENTITY_OTP_PROVIDER=smsc\nSMSC_API_KEY=" + key + "\n", []string{"SMSC_API_KEY="}, noKey},
			"smsc из окружения, ключа нет": {"IDENTITY_OTP_PROVIDER=mock\n", []string{"IDENTITY_OTP_PROVIDER=smsc"}, noKey},
			"другой провайдер":             {"IDENTITY_OTP_PROVIDER=http\nSMSC_API_KEY=" + key + "\n", nil, unknown},
			"ключ вместо провайдера":       {"IDENTITY_OTP_PROVIDER=" + key + "\n", nil, unknown},
		} {
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				d := newStandDir(t, standLine+c.vars, map[string]string{"mode": "stand\n", oldSet: "tag=main\n"})
				d.envs = c.envs
				if c.want == "" {
					_, docker := d.mustRun("up")
					assertStandPair(t, docker)
					return
				}
				for _, args := range [][]string{{"up"}, {"restore", "2026-12-20-0300"}} {
					d.mustRefuse(c.want, args...)
					if out, _, _ := d.run(args...); strings.Contains(out, key) {
						t.Errorf("senim %v печатает значение:\n%s", args, out)
					}
				}
			})
		}
	})

	t.Run("sigex symlink refuses before chown", func(t *testing.T) {
		t.Parallel()
		for _, name := range []string{sigexCert, sigexKey, "secrets/sigex", "secrets"} {
			d := newProdDir(t, map[string]string{oldSet: "tag=main\nmode=prod\n"})
			target := filepath.Join(t.TempDir(), "target")
			if err := os.Rename(d.path(name), target); err != nil {
				t.Fatal(err)
			}
			symlink(t, target, d.path(name))
			for _, args := range [][]string{{"up"}, {"restore", "2026-12-20-0300"}} {
				d.mustRefuse(name+" — символическая ссылка", args...)
				if perms := readFile(t, d.perms); strings.Contains(perms, "secrets") {
					t.Errorf("%s: права изменены до отказа:\n%s", name, perms)
				}
			}
		}

		// Ссылка появилась после проверки, пока шёл pull.
		d := newProdDir(t, nil)
		symlink(t, d.path(sigexCert), d.path(sigexKey+".link"))
		key := filepath.ToSlash(d.path(sigexKey))
		d.envs = []string{"FAKE_ON_PULL=mv -f '" + key + ".link' '" + key + "'"}
		out, _, code := d.run("up")
		if perms := readFile(t, d.perms); code != 1 || !strings.Contains(out, "символическая ссылка") || strings.Contains(perms, "secrets") {
			t.Errorf("код %d\n%s\n%s", code, out, perms)
		}
	})

	// Ссылки в tls/ (сертификат лежит в другом месте) у живого стенда работают — их проверка не касается.
	t.Run("tls symlink still works", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
		d.remove("tls/origin.pem")
		target := filepath.Join(t.TempDir(), "origin")
		d.write(target, "x", 0o600)
		symlink(t, target, d.path("tls/origin.pem"))
		d.mustRun("up")
	})

	// senim admin и senim operator: одно и то же с разной командой identity и разными словами.
	for cmd, c := range map[string]struct{ grant, prompt, done string }{
		"admin":    {"grant-admin", "Телефон администратора", "готово: этот человек — администратор"},
		"operator": {"grant-operator", "Телефон оператора", "готово: этот человек — оператор"},
	} {
		t.Run(cmd+" reads phone from stdin", func(t *testing.T) {
			for name, input := range map[string]string{"строка": phone + "\n", "без перевода строки": phone, "CRLF": phone + "\r\n"} {
				t.Run(name, func(t *testing.T) {
					t.Parallel()
					for mode, d := range map[string]*standDir{"prod": newProdDir(t, nil), "stand": newStandDir(t, standLine, map[string]string{"mode": "stand\n"})} {
						d.stdin = input
						out, docker := d.mustRun(cmd)
						assertPair(t, mode, docker)
						if last := docker[len(docker)-1]; !strings.HasSuffix(last, "run --rm --no-deps -T identity "+c.grant+" --phone "+phone) {
							t.Errorf("последний вызов docker: %s", last)
						}
						if strings.Contains(out, "7001234567") {
							t.Errorf("номер в выводе senim:\n%s", out)
						}
						if !strings.Contains(out, c.done) || strings.Contains(out, c.prompt) {
							t.Errorf("нужно «%s», а приглашения без терминала быть не должно:\n%s", c.done, out)
						}
					}
				})
			}
		})

		t.Run(cmd+" refuses without calling identity", func(t *testing.T) {
			t.Parallel()
			const secret = "7015550199" // не номер из подсказки отказа
			d := newProdDir(t, nil)
			for _, input := range []string{"", "\n", "не номер " + secret + "\n", "--phone " + secret + "\n", secret + ";id\n"} {
				d.stdin = input
				d.mustRefuse("нужен мобильный номер", cmd)
				if out, _, _ := d.run(cmd); strings.Contains(out, secret) {
					t.Errorf("отказ печатает введённое:\n%s", out)
				}
			}
			// Номер аргументом остался бы в истории оболочки и в ps.
			d.stdin = ""
			if out, docker, code := d.run(cmd, "+7"+secret); code != 2 || len(docker) > 0 || strings.Contains(out, secret) || !strings.Contains(out, "senim "+cmd+" ") {
				t.Errorf("номер аргументом: код %d, docker %q\n%s", code, docker, out)
			}
			d.stdin = "+7" + secret + "\n"
			for state, want := range map[string]string{"down": "сначала senim up", "fail": "роль не выдана"} {
				d.envs = []string{"FAKE_IDENTITY=" + state}
				out, _, code := d.run(cmd)
				if code != 1 || !strings.Contains(out, want) || strings.Contains(out, secret) {
					t.Errorf("identity %s: код %d, ожидался отказ «%s»\n%s", state, code, want, out)
				}
			}
		})
	}

	// С терминала номер спрашивается дважды: роль, выданную не тому человеку, команда снять не может. Терминал в тесте —
	// подмена is_terminal в копии senim.
	t.Run("terminal asks phone twice", func(t *testing.T) {
		t.Parallel()
		// Не номер из приглашения: его печатает сам senim.
		const phone, other = "+77051112233", "+77015550199"
		for _, cmd := range []string{"admin", "operator"} {
			d := newProdDir(t, nil)
			d.script = filepath.ToSlash(filepath.Join(d.bin, "senim-terminal"))
			d.write(d.script, replaceLines(t, "deploy/vps/senim", map[string]string{"is_terminal() { [ -t 0 ]; }": "is_terminal() { true; }"}), 0o600)
			for _, input := range []string{phone + "\n" + phone + "\n", phone + "\n+7 705 111-22-33\n"} {
				d.stdin = input
				out, docker := d.mustRun(cmd)
				if last := docker[len(docker)-1]; !strings.HasSuffix(last, " --phone "+phone) || strings.Count(out, "Телефон ") != 1 || !strings.Contains(out, "ещё раз") {
					t.Errorf("senim %s: %s\n%s", cmd, last, out)
				}
			}
			for name, second := range map[string]string{"другой": other + "\n", "пусто": "\n", "конец ввода": ""} {
				d.stdin = phone + "\n" + second
				d.mustRefuse("номера не совпали", cmd)
				if out, _, _ := d.run(cmd); strings.Contains(out, "7051112233") || strings.Contains(out, "7015550199") {
					t.Errorf("%s: номер в выводе:\n%s", name, out)
				}
			}
			// Первый ввод не похож на номер — второй раз не спрашивает.
			d.stdin = "нет\n" + phone + "\n"
			d.mustRefuse("нужен мобильный номер", cmd)
			if out, _, _ := d.run(cmd); strings.Contains(out, "ещё раз") {
				t.Errorf("спросил второй раз:\n%s", out)
			}
		}
	})

	// senim sms-check нужен до переключения провайдера и до первого up: запущенный identity и остальные данные владельца
	// ему не нужны, только ключ.
	t.Run("sms-check needs only key and phone", func(t *testing.T) {
		const key = "value-of-SMSC_API_KEY"
		for mode, build := range map[string]func(*testing.T) *standDir{
			"prod": func(t *testing.T) *standDir {
				d := newProdDir(t, map[string]string{sigexCert: "", "tls/origin.pem": ""})
				d.write(d.path("stand.vars"), strings.Replace(d.read("stand.vars"), "=value-of-IDENTITY_EMAIL_PROVIDER\n", "=\n", 1), 0o600)
				return d
			},
			"stand": func(t *testing.T) *standDir {
				return newStandDir(t, standLine+"IDENTITY_OTP_PROVIDER=mock\nSMSC_API_KEY="+key+"\n", map[string]string{"mode": "stand\n"})
			},
		} {
			t.Run(mode, func(t *testing.T) {
				t.Parallel()
				d := build(t)
				d.envs = []string{"FAKE_IDENTITY=down"}
				for _, input := range []string{phone + "\n", phone, phone + "\r\n", "+7 (700) 123-45-67\n"} {
					d.stdin = input
					out, docker := d.mustRun("sms-check")
					assertPair(t, mode, docker)
					if len(docker) != 1 || !strings.HasSuffix(docker[0], "run --rm --no-deps -T identity sms-check --phone "+phone) || strings.Contains(docker[0], key) {
						t.Errorf("вызовы docker: %q", docker)
					}
					if strings.Contains(out, "7001234567") || strings.Contains(out, key) || strings.Contains(out, "Телефон") {
						t.Errorf("в выводе номер, ключ или приглашение без терминала:\n%s", out)
					}
				}

				d.envs = []string{"FAKE_IDENTITY=fail"}
				if out, _, code := d.run("sms-check"); code != 1 || !strings.Contains(out, "проверка не прошла") || strings.Contains(out, "7001234567") {
					t.Errorf("отказ identity: код %d\n%s", code, out)
				}
				d.envs = []string{"SMSC_API_KEY="}
				d.mustRefuse("SMSC_API_KEY пуст", "sms-check")
			})
		}
	})

	t.Run("sms-check refuses without calling docker", func(t *testing.T) {
		t.Parallel()
		const secret = "7015550199" // не номер из подсказки отказа
		d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
		d.stdin = phone + "\n"
		d.mustRefuse("SMSC_API_KEY пуст", "sms-check")
		d.write(d.path("stand.vars"), d.read("stand.vars")+"SMSC_API_KEY=x\n", 0o600)
		for _, input := range []string{"", "\n", "не номер " + secret + "\n", "--phone " + secret + "\n", secret + ";id\n"} {
			d.stdin = input
			d.mustRefuse("нужен мобильный номер", "sms-check")
			if out, _, _ := d.run("sms-check"); strings.Contains(out, secret) {
				t.Errorf("отказ печатает введённое:\n%s", out)
			}
		}
		if out, docker, code := d.run("sms-check", "+7"+secret); code != 2 || len(docker) > 0 || strings.Contains(out, secret) || !strings.Contains(out, "senim sms-check ") {
			t.Errorf("номер аргументом: код %d, docker %q\n%s", code, docker, out)
		}
	})

	// Проверка ничего не меняет, поэтому с терминала номер спрашивается один раз.
	t.Run("sms-check asks phone once", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		d.script = filepath.ToSlash(filepath.Join(d.bin, "senim-terminal"))
		d.write(d.script, replaceLines(t, "deploy/vps/senim", map[string]string{"is_terminal() { [ -t 0 ]; }": "is_terminal() { true; }"}), 0o600)
		d.stdin = "+77051112233\n"
		out, docker := d.mustRun("sms-check")
		if len(docker) != 1 || !strings.HasSuffix(docker[0], " --phone +77051112233") || strings.Count(out, "Телефон ") != 1 || strings.Contains(out, "ещё раз") || strings.Contains(out, "7051112233") {
			t.Errorf("вызовы docker: %q\n%s", docker, out)
		}
	})

	t.Run("init passes mode to tools", func(t *testing.T) {
		t.Parallel()
		for want, args := range map[string][]string{
			"init --prod arna.example.kz": {"init", "--prod", "arna.example.kz"},
			"init arna.example.kz":        {"init", "arna.example.kz"},
		} {
			d := newProdDir(t, nil)
			d.write(d.path("compose.stand.yaml"), "services: {}\n", 0o600)
			d.remove("stand.vars", "mode")
			_, docker := d.mustRun(args...)
			if last := docker[len(docker)-1]; !strings.HasSuffix(last, "/tools:main "+want) {
				t.Errorf("senim %v: %s", args, last)
			}
		}
	})

	t.Run("init refuses doubtful mode", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, nil)
		for _, args := range [][]string{{"init", "--prod"}, {"init", "arna.example.kz", "--prod"}, {"init", "-prod"}, {"init", "--Prod", "arna.example.kz"}} {
			if out, docker, code := d.run(args...); code != 2 || len(docker) > 0 {
				t.Errorf("senim %v: код %d, docker %q\n%s", args, code, docker, out)
			}
		}
		// Каталог уже с режимом — и стендовый, и боевой, и с одной половиной метки.
		init := []string{"init", "--prod", "arna.example.kz"}
		d.mustRefuse("только в новом каталоге", init...)
		d.remove("mode")
		d.mustRefuse("только в новом каталоге", init...)
		d.write(d.path("mode"), "stand\n", 0o600)
		d.remove("stand.vars")
		d.mustRefuse("только в новом каталоге", init...)
		// Тома прежнего стенда — любой из трёх: в них его данные, события и файлы.
		d.remove("mode")
		for _, volume := range []string{"pg-data", "nats-data", "storage"} {
			d.envs = []string{"FAKE_VOLUME=" + volume}
			out, docker, code := d.run(init...)
			if code != 1 || !strings.Contains(out, "том senim_"+volume) || strings.Contains(strings.Join(docker, "\n"), "run ") {
				t.Errorf("том %s: код %d, docker %q\n%s", volume, code, docker, out)
			}
		}
	})
}

// symlink создаёт ссылку; без права на ссылки (Windows без режима разработчика) тест пропускается.
func symlink(t *testing.T, target, link string) {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		if runtime.GOOS == "windows" {
			t.Skip("нет права на символические ссылки: ", err)
		}
		t.Fatal(err)
	}
}

// Прерванный init: нет его последнего файла (или он пуст). Удалять каталог senim не советует никогда: в stand.vars — ключи,
// без которых копии не расшифровать, а «ни томов, ни копий» бывает и у рабочего каталога (другой сервер, другое имя проекта).
func TestSenimUnfinishedInit(t *testing.T) {
	const (
		rename = "переименуйте каталог целиком"
		build  = "--entrypoint natsconf"
		giveUp = "верните их из своей копии каталога"
	)
	initProd := []string{"init", "--prod", "arna.example.kz"}
	// refuse — отказ; единственный допустимый вызов docker — список томов, он ничего не меняет.
	refuse := func(t *testing.T, d *standDir, want string, args ...string) string {
		t.Helper()
		out, docker, code := d.run(args...)
		if code != 1 || !strings.Contains(out, want) {
			t.Errorf("senim %v: код %d, ожидался отказ «%s»\n%s", args, code, want, out)
		}
		if strings.Contains(strings.ToLower(out), "удалите") {
			t.Errorf("senim %v советует удалить:\n%s", args, out)
		}
		for _, call := range docker {
			if call != "volume ls -q" {
				t.Errorf("отказ после вызова docker %s", call)
			}
		}
		return out
	}

	for name, c := range map[string]struct {
		drop  []string
		args  []string
		other string // отказ, когда есть тома, наборы копий или Docker не ответил
	}{
		"нет mode, up":   {[]string{"mode", rolesFile}, []string{"up"}, "создайте файл mode со строкой prod"},
		"нет mode, init": {[]string{"mode", rolesFile}, initProd, "только в новом каталоге"},
		"init":           {[]string{rolesFile}, initProd, "только в новом каталоге"},
		"up":             {[]string{rolesFile}, []string{"up"}, giveUp},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			for _, empty := range []bool{false, true} {
				newBroken := func() *standDir {
					d := newProdDir(t, nil)
					d.remove(append([]string{lastInitFile}, c.drop...)...)
					if empty {
						d.write(d.path(lastInitFile), "", 0o600)
					}
					return d
				}
				d := newBroken()
				dir := filepath.ToSlash(d.dir)
				out := refuse(t, d, rename, c.args...)
				for _, want := range []string{"init прерван", "mv " + dir + " " + dir + ".old", "проекта senim", "stand.vars", "ИИН, БИН и IBAN"} {
					if !strings.Contains(out, want) {
						t.Errorf("в отказе нет «%s»:\n%s", want, out)
					}
				}
				// Имя .old занято: mv положил бы каталог внутрь него.
				if err := os.Mkdir(d.dir+".old", 0o700); err != nil {
					t.Fatal(err)
				}
				if out := refuse(t, d, rename, c.args...); strings.Contains(out, dir+".old ") {
					t.Errorf("предложено занятое имя:\n%s", out)
				}
				for _, env := range []string{"FAKE_VOLUME=pg-data", "FAKE_VOLUME=nats-data", "FAKE_VOLUME=storage", "FAKE_DOCKER=down"} {
					d.envs = []string{env}
					if out := refuse(t, d, c.other, c.args...); strings.Contains(out, rename) {
						t.Errorf("%s: совет начать заново:\n%s", env, out)
					}
				}
				withSet := newBroken()
				withSet.write(withSet.path(oldSet), "tag=main\n", 0o600)
				if out := refuse(t, withSet, c.other, c.args...); strings.Contains(out, rename) {
					t.Errorf("есть набор копий, а совет — начать заново:\n%s", out)
				}
			}
		})
	}

	// Не хватает только nats.conf: отказ у команд, которые поднимают nats, — с командой, которая его соберёт.
	t.Run("only nats.conf is missing", func(t *testing.T) {
		t.Parallel()
		d := newStandDir(t, standLine, map[string]string{"mode": "stand\n", oldSet: "tag=main\n"})
		d.envs = []string{"SENIM_CONFIRM=stand.example.kz"}
		dir := filepath.ToSlash(d.dir)
		check := func(state string) {
			for _, args := range [][]string{{"up"}, {"restore", "2026-12-20-0300"}} {
				out := refuse(t, d, build, args...)
				for _, want := range []string{"mkdir -p " + dir + "/nats && ", "-v " + dir + ":/out", "/tools:", "-vars /out/stand.vars -out /out/" + lastInitFile} {
					if !strings.Contains(out, want) {
						t.Errorf("%s, senim %v: в команде нет «%s»:\n%s", state, args, want, out)
					}
				}
				if got := strings.Contains(out, "senim down && sudo rmdir "+dir+"/"+lastInitFile+" && "); got != (state == "каталог") {
					t.Errorf("%s, senim %v: rmdir в команде — %v:\n%s", state, args, got, out)
				}
			}
			for _, args := range [][]string{{"reseed"}, {"memo"}, {"backup"}, {"logs"}, {"down"}} {
				_, docker := d.mustRun(args...)
				assertStandPair(t, docker)
				// Сервисы поднимаются только поимённо, разовые запуски — без зависимостей: nats не стартует.
				for _, call := range docker {
					if strings.Contains(call, " up ") && !strings.HasSuffix(call, " up -d --wait postgres") ||
						strings.Contains(call, " run ") && !strings.Contains(call, " --no-deps ") {
						t.Errorf("%s, senim %v поднимает nats: docker %s", state, args, call)
					}
				}
			}
		}
		d.remove(lastInitFile)
		check("нет файла")
		d.write(d.path(lastInitFile), "", 0o600)
		check("пустой")
		d.remove(lastInitFile)
		if err := os.Mkdir(d.path(lastInitFile), 0o700); err != nil {
			t.Fatal(err)
		}
		check("каталог")
	})
}

// sudo сбрасывает окружение: senim из подсказки взял бы /opt/senim и проект senim — и остановил бы другой стенд. Каталог и
// проект не по умолчанию — в самой команде.
func TestSenimSudoHintKeepsDirAndProject(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
	d.remove(lastInitFile)
	if err := os.Mkdir(d.path(lastInitFile), 0o700); err != nil {
		t.Fatal(err)
	}
	dir := filepath.ToSlash(d.dir)
	byDefault := filepath.ToSlash(filepath.Join(d.bin, "senim-default-dir"))
	d.write(byDefault, replaceLines(t, "deploy/vps/senim", map[string]string{"DEFAULT_DIR=/opt/senim": "DEFAULT_DIR=" + dir}), 0o600)
	for _, c := range []struct{ script, project, want string }{
		{"", "", "sudo env SENIM_DIR=" + dir + " " + dir + "/senim down && "},
		{"", "senim-2", "sudo env SENIM_DIR=" + dir + " COMPOSE_PROJECT_NAME=senim-2 " + dir + "/senim down && "},
		{byDefault, "senim-2", "sudo env COMPOSE_PROJECT_NAME=senim-2 " + dir + "/senim down && "},
		{byDefault, "", "sudo " + dir + "/senim down && "},
	} {
		d.script, d.envs = c.script, nil
		if c.project != "" {
			d.envs = []string{"COMPOSE_PROJECT_NAME=" + c.project}
		}
		d.mustRefuse(": "+c.want, "up")
	}
}

// Без 00-roles.sql Postgres поднялся бы на пустом томе без ролей баз: reseed отказывает до docker и до вопроса о домене.
func TestSenimReseedNeedsRoles(t *testing.T) {
	t.Parallel()
	for name, spoil := range map[string]func(d *standDir){
		"нет файла": func(d *standDir) { d.remove(rolesFile) },
		"пустой":    func(d *standDir) { d.write(d.path(rolesFile), "", 0o600) },
	} {
		d := newStandDir(t, standLine, map[string]string{"mode": "stand\n"})
		d.envs = []string{"SENIM_CONFIRM=stand.example.kz"}
		spoil(d)
		d.mustRefuse("нет или пуст "+rolesFile, "reseed")
		// init не дошёл и до nats.conf, данных нет — совет тот же, что у up.
		d.remove(lastInitFile)
		out, docker, code := d.run("reseed")
		if code != 1 || !strings.Contains(out, "init прерван") || !slices.Equal(docker, []string{"volume ls -q"}) {
			t.Errorf("%s: код %d, docker %q\n%s", name, code, docker, out)
		}
	}
}

// Команда возврата несёт каталог и проект не по умолчанию (как подсказка с sudo), а на /opt/senim остаётся короткой.
func TestSenimWayBackKeepsDirAndProject(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, standLine, map[string]string{"mode": "stand\n", oldSet: "tag=main\n"})
	dir := filepath.ToSlash(d.dir)
	byDefault := filepath.ToSlash(filepath.Join(d.bin, "senim-default-dir"))
	d.write(byDefault, replaceLines(t, "deploy/vps/senim", map[string]string{"DEFAULT_DIR=/opt/senim": "DEFAULT_DIR=" + dir}), 0o600)
	const tag, set = "SENIM_TAG=sha-0123456 ", " 2026-12-21-0300"
	for _, c := range []struct{ script, project, back, up string }{
		{byDefault, "", tag + "senim restore" + set, " — senim up "},
		{byDefault, "senim-2", "sudo env COMPOSE_PROJECT_NAME=senim-2 " + tag + dir + "/senim restore" + set, " — sudo env COMPOSE_PROJECT_NAME=senim-2 " + dir + "/senim up "},
		{"", "", "sudo env SENIM_DIR=" + dir + " " + tag + dir + "/senim restore" + set, " — sudo env SENIM_DIR=" + dir + " " + dir + "/senim up "},
	} {
		d.script = c.script
		envs := []string{"SENIM_CONFIRM=stand.example.kz"}
		if c.project != "" {
			envs = append(envs, "COMPOSE_PROJECT_NAME="+c.project)
		}
		d.envs = envs
		for _, args := range [][]string{{"reseed"}, {"restore", "2026-12-20-0300"}} {
			if out, _ := d.mustRun(args...); !strings.Contains(out, "; вернуть как было — "+c.back+"\n") {
				t.Errorf("senim %v: нет «%s»:\n%s", args, c.back, out)
			}
		}
		d.envs = append(envs, "FAKE_ON_UP=exit 1")
		if out, _, code := d.run("restore", "2026-12-20-0300"); code == 0 || !strings.Contains(out, "вернуть как было — "+c.back+",") || !strings.Contains(out, c.up) {
			t.Errorf("обрыв restore: код %d, нужны «%s» и «%s»:\n%s", code, c.back, c.up, out)
		}
	}
}

// После начала замены данных любой обрыв restore печатает команду возврата к страховочному набору.
func TestSenimRestoreAlwaysPrintsWayBack(t *testing.T) {
	const (
		tag  = "вернуть как было — "
		back = "SENIM_TAG=sha-0123456 "
	)
	for name, env := range map[string]string{
		"сбой restore":                "FAKE_ON_RESTORE=exit 1",
		"сбой последнего up":          "FAKE_ON_UP=exit 1",
		"прерван последний up":        `FAKE_ON_UP=kill -TERM "$PPID"`,
		"пропал сертификат":           `FAKE_ON_RESTORE=: >"$SENIM_DIR/tls/origin.pem"`,
		"ключ SIGEX подменён ссылкой": `FAKE_ON_RESTORE=mv -f "$SENIM_DIR/key.link" "$SENIM_DIR/` + sigexKey + `"`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := newProdDir(t, map[string]string{oldSet: "tag=main\nmode=prod\n"})
			if strings.Contains(env, "key.link") {
				symlink(t, d.path(sigexCert), d.path("key.link"))
			}
			d.envs = []string{env}
			out, _, code := d.run("restore", "2026-12-20-0300")
			if code == 0 || strings.Count(out, tag) != 1 || !strings.Contains(out, back) || strings.Contains(out, "восстановлено из набора") {
				t.Errorf("код %d, нужна одна команда «%s»:\n%s", code, back, out)
			}
		})
	}
	t.Run("успех и отказ до замены", func(t *testing.T) {
		t.Parallel()
		d := newProdDir(t, map[string]string{oldSet: "tag=main\nmode=prod\n"})
		if out, _ := d.mustRun("restore", "2026-12-20-0300"); strings.Count(out, tag) != 1 || !strings.Contains(out, back) || strings.Contains(out, "не завершено") {
			t.Errorf("успешный restore:\n%s", out)
		}
		d.remove(sigexKey)
		if out, _, _ := d.run("restore", "2026-12-20-0300"); strings.Contains(out, tag) {
			t.Errorf("данные не менялись, а совет — вернуть:\n%s", out)
		}
	})
}

// Каталог без обеих половин метки, но с secrets/sigex, — не стенд старше режимов: secrets/sigex создаёт только init --prod.
func TestSenimUnmarkedDirWithSigex(t *testing.T) {
	t.Parallel()
	d := newStandDir(t, "", map[string]string{sigexKey: "подделка"})
	before := d.read("stand.vars")
	for _, args := range everyCommand {
		d.mustRefuse("SENIM_MODE=prod", args...)
	}
	d.mustRefuse("если это стенд — уберите", "up")
	if d.exists("mode") || d.read("stand.vars") != before {
		t.Error("каталог помечен")
	}
	// Метка стенда есть — каталог не под сомнением, даже если в нём лежат файлы SIGEX.
	marked := newStandDir(t, standLine, map[string]string{"mode": "stand\n", sigexKey: "подделка"})
	marked.mustRun("logs")
}

// Данные и секреты каталога (protected в tools-entrypoint.sh), если они лежат в deploy/vps, не попадают ни в контекст сборки
// образов, ни в git. Контекст у всех образов один — корень репозитория, .dockerignore тоже один.
func TestSecretsStayOutOfImagesAndGit(t *testing.T) {
	for file, line := range map[string]string{".dockerignore": "deploy/vps/secrets", ".gitignore": "deploy/vps/secrets/"} {
		if !slices.Contains(strings.Split(readText(t, file), "\n"), line) {
			t.Errorf("%s: нет строки %s", file, line)
		}
	}
}

// init в образе tools: обе половины метки (файл mode и SENIM_MODE), при --prod — каталог secrets/sigex. standinit собран из
// этого репозитория, остальные программы образа — поддельные.
func TestInitWritesMode(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("нет sh: гоняет CI")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	newInit := func(t *testing.T) (d *standDir, init func(args ...string) (string, error)) {
		tmp := filepath.ToSlash(t.TempDir())
		d = &standDir{t: t, dir: tmp + "/out"}
		d.write(d.path("compose.yaml"), "", 0o600)
		for _, name := range []string{"devcerts", "dbinit", "natsconf"} {
			d.write(tmp+"/bin/"+name, "#!/bin/sh\necho \"$0 $*\" >>'"+tmp+"/order'\n", 0o700)
		}
		d.write(tmp+"/bin/standinit", "#!/bin/sh\n[ \"$1\" = vars ] || exit 0\nexport STANDINIT_MAIN=1\nexec '"+filepath.ToSlash(exe)+"' \"$@\"\n", 0o700)
		d.write(tmp+"/entrypoint.sh", replaceLines(t, "deploy/vps/tools-entrypoint.sh", map[string]string{"OUT=/out": "OUT=" + d.dir}), 0o600)
		return d, func(args ...string) (string, error) {
			cmd := exec.Command("sh", append([]string{tmp + "/entrypoint.sh", "init"}, args...)...) //nolint:gosec // G204: свой скрипт
			cmd.Env = append(os.Environ(), "PATH="+filepath.FromSlash(tmp+"/bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
			b, err := cmd.CombinedOutput()
			return string(b), err
		}
	}

	for mode, args := range map[string][]string{"stand": {"arna.example.kz"}, "prod": {"--prod", "arna.example.kz"}} {
		t.Run("init "+mode, func(t *testing.T) {
			t.Parallel()
			d, init := newInit(t)
			if out, err := init(args...); err != nil {
				t.Fatalf("%v\n%s", err, out)
			}
			if got := d.read("mode"); got != mode+"\n" {
				t.Errorf("mode = %q", got)
			}
			if strings.Count(d.read("stand.vars"), "\nSENIM_MODE="+mode+"\n") != 1 {
				t.Errorf("в stand.vars нет одной строки SENIM_MODE=%s", mode)
			}
			// Последние шаги init — 00-roles.sql, затем nats/nats.conf: по ним senim узнаёт завершённый init.
			order := strings.Split(strings.TrimSpace(d.read("../order")), "\n")
			if last := order[len(order)-1]; !strings.HasSuffix(last, "-out "+d.dir+"/"+lastInitFile) {
				t.Errorf("последний шаг init — %s", last)
			}
			if prev := order[len(order)-2]; !strings.HasSuffix(prev, "-out "+d.dir+"/"+rolesFile) {
				t.Errorf("предпоследний шаг init — %s", prev)
			}
			if got := d.exists("secrets/sigex"); got != (mode == "prod") {
				t.Errorf("secrets/sigex есть: %v", got)
			}
			before := d.read("stand.vars")
			for _, again := range [][]string{{"other.example.kz"}, {"--prod", "other.example.kz"}} {
				if out, err := init(again...); err == nil || d.read("stand.vars") != before || d.read("mode") != mode+"\n" {
					t.Errorf("повторный init %v: %v\n%s", again, err, out)
				} else if !strings.Contains(out, "переименуйте каталог целиком") || strings.Contains(out, "удалите") {
					// В stand.vars — ключи шифрования: удалять каталог советовать нельзя.
					t.Errorf("повторный init %v:\n%s", again, out)
				}
			}
			// Удалён только stand.vars: файл mode по-прежнему держит режим.
			d.remove("stand.vars", "postgres/init/01-web.sql")
			if out, err := init(args...); err == nil || !strings.Contains(out, "mode уже есть") {
				t.Errorf("init при файле mode: %v\n%s", err, out)
			}
		})
	}

	t.Run("bad domain leaves no mode", func(t *testing.T) {
		t.Parallel()
		d, init := newInit(t)
		for _, args := range [][]string{{"--prod", "https://arna.example.kz"}, {"--prod"}, {"--prod", "--prod"}} {
			if out, err := init(args...); err == nil {
				t.Errorf("init %v прошёл\n%s", args, out)
			}
			if d.exists("mode") || d.exists("stand.vars") || d.exists("secrets") {
				t.Errorf("init %v: отказ оставил файлы — повторить нельзя", args)
			}
		}
	})
}

// TestMain: с STANDINIT_MAIN тестовая программа — сама команда standinit (её зовёт tools-entrypoint.sh в TestInitWritesMode).
func TestMain(m *testing.M) {
	if os.Getenv("STANDINIT_MAIN") != "" {
		main()
		return
	}
	os.Exit(m.Run())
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
	bundle := []string{"backup-entrypoint.sh", "compose.prod.yaml", "compose.stand.yaml", "compose.yaml", "envoy/edge.yaml", "postgres-entrypoint.sh", "senim"}
	for _, name := range bundle {
		d.write(tmp+"/bundle/"+name, readText(t, "deploy/vps/"+name), 0o600)
		d.write(d.path(name), "прежняя версия\n", 0o600)
	}
	own := []string{"stand.vars", "mode", sigexCert, "backups/x/manifest"}
	for _, name := range own {
		d.write(tmp+"/bundle/"+name, "чужой", 0o600)
		d.write(d.path(name), "свой", 0o600)
	}
	d.write(tmp+"/entrypoint.sh", replaceLines(t, "deploy/vps/tools-entrypoint.sh",
		map[string]string{"OUT=/out": "OUT=" + d.dir, "BUNDLE=/bundle": "BUNDLE=" + tmp + "/bundle"}), 0o600)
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
	for _, name := range own {
		if d.read(name) != "свой" {
			t.Errorf("install заменил %s", name)
		}
	}
	if again := install(); len(again) != 0 {
		t.Errorf("повторный install заменил неизменившиеся файлы: %q", again)
	}
}

func assertStandPair(t *testing.T, docker []string) {
	t.Helper()
	assertPair(t, "stand", docker)
}

// assertPair — каждый docker compose запущен с парой compose.yaml и compose.<mode>.yaml, в этом порядке.
func assertPair(t *testing.T, mode string, docker []string) {
	t.Helper()
	pair := regexp.MustCompile(`^compose -p senim --project-directory (\S+) -f (\S+)/compose\.yaml -f (\S+)/compose\.` + mode + `\.yaml --env-file (\S+)/stand\.vars `)
	seen := false
	for _, call := range docker {
		if !strings.HasPrefix(call, "compose ") {
			continue
		}
		seen = true
		m := pair.FindStringSubmatch(call)
		if m == nil || m[1] != m[2] || m[1] != m[3] || m[1] != m[4] {
			t.Errorf("docker compose не парой %s: %s", mode, call)
		}
	}
	if !seen {
		t.Errorf("docker compose не вызван: %q", docker)
	}
}
