package main

import (
	"context"
	"io"
	"strings"
	"testing"

	"github.com/moby/moby/api/types/container"
	"github.com/testcontainers/testcontainers-go"
	tcexec "github.com/testcontainers/testcontainers-go/exec"
	tcpg "github.com/testcontainers/testcontainers-go/modules/postgres"
)

// backup-entrypoint.sh на настоящем Postgres 17 в том же образе, что у контейнера backup. Весь путь (senim backup и
// restore, TLS, роли postgres/init) проходит deploy/vps/smoke.sh.

const (
	goodSet = "2026-01-01-0300"
	badSet  = "2026-01-02-0300"
	// withACLSet — набор базы с правами по умолчанию.
	withACLSet = "2026-01-03-0300"
)

// backupBox — контейнер с базами web и identity, файлами web в /storage и скриптом копий.
type backupBox struct {
	t   *testing.T
	ctr *tcpg.PostgresContainer
}

// try — sh -c в контейнере: вывод и код выхода.
func (b backupBox) try(script string) (string, int) {
	b.t.Helper()
	code, r, err := b.ctr.Exec(context.Background(), []string{"sh", "-c", script}, tcexec.Multiplexed())
	if err != nil {
		b.t.Fatal(err)
	}
	out, err := io.ReadAll(r)
	if err != nil {
		b.t.Fatal(err)
	}
	return string(out), code
}

func (b backupBox) must(script string) string {
	b.t.Helper()
	out, code := b.try(script)
	if code != 0 {
		b.t.Fatalf("код %d: %s\n%s", code, script, out)
	}
	return strings.TrimSpace(out)
}

// web — запрос к базе web от её владельца.
func (b backupBox) web(sql string) string {
	b.t.Helper()
	return b.must("psql -X -U web -d web -v ON_ERROR_STOP=1 -qtA <<'SQL'\n" + sql + "\nSQL")
}

func (b backupBox) restore(set string) (string, int) {
	b.t.Helper()
	return b.try(backupCommand + "restore " + set)
}

const backupCommand = "WEB_DB_PASSWORD=aa11 IDENTITY_OWNER_PASSWORD=bb22 SENIM_TAG=main sh /backup.sh "

// newBackupBox — в базе web запись old, в /storage файлы old.txt и .hidden; набор goodSet сделан с них. Затем запись и
// файл заменены на new.
func newBackupBox(t *testing.T) backupBox {
	t.Helper()
	script := replaceLines(t, "deploy/vps/backup-entrypoint.sh", map[string]string{
		"export PGHOST=postgres PGPORT=5432 PGSSLMODE=verify-full PGSSLROOTCERT=/certs/ca.pem PGCONNECT_TIMEOUT=10": "export PGHOST=127.0.0.1 PGPORT=5432 PGSSLMODE=disable",
	})
	ctr, err := tcpg.Run(context.Background(), "postgres:17-alpine",
		tcpg.WithPassword("super"),
		testcontainers.WithFiles(testcontainers.ContainerFile{
			Reader: strings.NewReader(script), ContainerFilePath: "/backup.sh", FileMode: 0o644,
		}),
		// Без init Postgres — PID 1 и принимает осиротевший gunzip (tar оборвал повреждённый архив) за свой упавший процесс.
		testcontainers.WithHostConfigModifier(func(h *container.HostConfig) {
			h.Init = new(true)
			h.Tmpfs = map[string]string{"/storage": "size=8m"} // место в томе кончается и в тесте
		}),
		tcpg.BasicWaitStrategies(),
	)
	testcontainers.CleanupContainer(t, ctr)
	if err != nil {
		t.Fatal(err)
	}
	b := backupBox{t, ctr}
	b.must(`psql -X -U postgres -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE ROLE web LOGIN PASSWORD 'aa11';
CREATE ROLE identity_owner LOGIN PASSWORD 'bb22';
CREATE ROLE reader;
CREATE DATABASE web OWNER web;
CREATE DATABASE identity OWNER identity_owner;
\connect web
ALTER SCHEMA public OWNER TO web;
\connect identity
ALTER SCHEMA public OWNER TO identity_owner;
SQL
mkdir -p /backups /storage/dir
echo old >/storage/dir/old.txt
echo old >/storage/.hidden
chown -R 1000:1000 /storage
chmod 0750 /storage`)
	b.web(`CREATE TABLE note (text text); INSERT INTO note VALUES ('old');`)
	b.must(backupCommand + "now && mv /backups/2* /backups/" + goodSet)
	b.web(`UPDATE note SET text = 'new';`)
	b.must("rm -r /storage/dir /storage/.hidden && echo new >/storage/new.txt")
	return b
}

// files — содержимое /storage: имена от корня тома.
func (b backupBox) files() string {
	b.t.Helper()
	return b.must("cd /storage && find . -type f | sort | tr '\\n' ' '")
}

// Повреждённый архив файлов — отказ, пока и базы, и файлы прежние.
func TestRestoreRefusesBrokenStorage(t *testing.T) {
	t.Parallel()
	b := newBackupBox(t)
	for name, spoil := range map[string]string{
		"обрезан":       "head -c 100 /backups/" + goodSet + "/storage.tar.gz",
		"без хвоста":    "head -c -4 /backups/" + goodSet + "/storage.tar.gz",
		"пустой файл":   "true",
		"не архив":      "echo files",
		"не tar в gzip": "echo files | gzip",
	} {
		b.must("rm -rf /backups/" + badSet + " && cp -r /backups/" + goodSet + " /backups/" + badSet + " && { " + spoil + "; } >/backups/" + badSet + "/storage.tar.gz")
		out, code := b.restore(badSet)
		if code == 0 || !strings.Contains(out, "storage.tar.gz") || !strings.Contains(out, "данные не тронуты") {
			t.Errorf("%s: код %d, нужен отказ до изменений:\n%s", name, code, out)
		}
		if note, files := b.web("SELECT text FROM note"), b.files(); note != "new" || files != "./new.txt" {
			t.Errorf("%s: данные сменились: запись %q, файлы %q", name, note, files)
		}
		if left := b.must("ls -A /storage"); left != "new.txt" {
			t.Errorf("%s: в томе осталось лишнее: %q", name, left)
		}
	}

	if out, code := b.restore(goodSet); code != 0 {
		t.Fatalf("целый набор: код %d\n%s", code, out)
	}
	if note, files := b.web("SELECT text FROM note"), b.files(); note != "old" || files != "./.hidden ./dir/old.txt" {
		t.Errorf("после restore: запись %q, файлы %q", note, files)
	}
	if left, owner := b.must("ls -A /storage | tr '\\n' ' '"), b.must("stat -c '%u:%g %a' /storage"); left != ".hidden dir" || owner != "1000:1000 750" {
		t.Errorf("корень тома: %q, владелец и права %s", left, owner)
	}
}

// ALTER DEFAULT PRIVILEGES в схеме public: права новее набора исчезают, права из набора возвращаются.
func TestRestoreDefaultPrivileges(t *testing.T) {
	t.Parallel()
	b := newBackupBox(t)
	const (
		grant = `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO reader WITH GRANT OPTION;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON TYPES TO reader;`
		list = `SELECT string_agg(defaclobjtype::text || defaclacl::text, ' ' ORDER BY defaclobjtype) FROM pg_default_acl;`
	)
	b.web(grant)
	granted := b.web(list)
	if granted == "" {
		t.Fatal("права по умолчанию не заданы — проверять нечего")
	}
	b.must(backupCommand + "now && mv $(ls -d /backups/2* | grep -v " + goodSet + ") /backups/" + withACLSet)

	if out, code := b.restore(goodSet); code != 0 {
		t.Fatalf("набор без прав по умолчанию: код %d\n%s", code, out)
	}
	if got, note := b.web(list), b.web("SELECT text FROM note"); got != "" || note != "old" {
		t.Errorf("права пережили restore: %q, запись %q", got, note)
	}
	// Второй набор восстанавливается и поверх тех же прав.
	b.web(grant)
	if out, code := b.restore(withACLSet); code != 0 {
		t.Fatalf("набор с правами по умолчанию: код %d\n%s", code, out)
	}
	if got, note := b.web(list), b.web("SELECT text FROM note"); got != granted || note != "new" {
		t.Errorf("права из набора: %q, нужны %q; запись %q", got, granted, note)
	}
}

// Незавершённые загрузки (uploads/ в корне тома) — не файлы сайта: в набор не попадают. Папка с тем же именем глубже —
// обычные файлы.
func TestBackupSkipsUploads(t *testing.T) {
	t.Parallel()
	b := newBackupBox(t)
	b.must("mkdir -p /storage/uploads/deep /storage/dir/uploads && echo x | tee /storage/uploads/x /storage/uploads/deep/x >/storage/dir/uploads/x")

	b.must(backupCommand + "now && mv $(ls -d /backups/2* | grep -v " + goodSet + ") /backups/" + badSet)
	if list := b.must("tar -tzf /backups/" + badSet + "/storage.tar.gz | sort | tr '\\n' ' '"); list != "./ ./dir/ ./dir/uploads/ ./dir/uploads/x ./new.txt" {
		t.Errorf("в наборе %q, нужны файлы web без ./uploads", list)
	}
}

// Остаток restore, убитого KILL: в ночной набор не попадает, а повтору restore не мешает, даже если занял весь том.
func TestRestoreLeftovers(t *testing.T) {
	t.Parallel()
	b := newBackupBox(t)
	b.must("mkdir /storage/.restore-killed && ! head -c 20000000 /dev/zero >/storage/.restore-killed/big 2>/dev/null")

	b.must(backupCommand + "now && mv $(ls -d /backups/2* | grep -v " + goodSet + ") /backups/" + badSet)
	if list := b.must("tar -tzf /backups/" + badSet + "/storage.tar.gz | tr '\\n' ' '"); list != "./ ./new.txt" {
		t.Errorf("в наборе %q, нужны только файлы web", list)
	}

	if out, code := b.restore(goodSet); code != 0 {
		t.Fatalf("restore после убитого: код %d\n%s", code, out)
	}
	if left := b.must("ls -A /storage | tr '\\n' ' '"); left != ".hidden dir" {
		t.Errorf("в томе: %q", left)
	}
}

// Второй restore, пока идёт первый, — отказ: распаковку первого он не удаляет, первый заканчивает.
func TestRestoreRefusesSecond(t *testing.T) {
	t.Parallel()
	b := newBackupBox(t)
	restore := backupCommand + "restore " + goodSet
	// Первый restore ждёт таблицу, занятую другим соединением.
	out := b.must(`db() { psql -X -U postgres -d web -qtA -c "$1"; }
until_is() { i=0; until [ "$(db "$1")" = 1 ]; do i=$((i + 1)); [ $i -lt 100 ] || { echo "не дождались: $1"; exit 1; }; sleep 0.2; done; }
psql -X -U web -d web -c "BEGIN; LOCK TABLE note; SELECT pg_sleep(120)" >/dev/null 2>&1 &
until_is "SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep'"
{ ` + restore + ` >/first.log 2>&1; echo "первый: код $?" >>/first.log; } &
until_is "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"
` + restore + ` 2>&1; echo "второй: код $?"
echo "распаковок: $(ls -d /storage/.restore-* | wc -l)"
db "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE wait_event = 'PgSleep'" >/dev/null
wait
cat /first.log`)
	for _, want := range []string{"другой restore ещё идёт, данные не тронуты", "второй: код 1", "распаковок: 1", "первый: код 0"} {
		if !strings.Contains(out, want) {
			t.Errorf("нет «%s»:\n%s", want, out)
		}
	}
	if note, files := b.web("SELECT text FROM note"), b.files(); note != "old" || files != "./.hidden ./dir/old.txt" {
		t.Errorf("после restore: запись %q, файлы %q", note, files)
	}
}
