package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// Комплект стенда на VPS (deploy/vps) и образ web-stand: сверки, которые не видны ни одному из файлов по отдельности.

type composeService struct {
	Image    string   `yaml:"image"`
	Command  any      `yaml:"command"`
	Restart  string   `yaml:"restart"`
	Profiles []string `yaml:"profiles"`
	MemLimit string   `yaml:"mem_limit"`
}

func readCompose(t *testing.T) map[string]composeService {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, "deploy/vps/compose.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Services map[string]composeService `yaml:"services"`
	}
	if err := yaml.Unmarshal(b, &file); err != nil {
		t.Fatal(err)
	}
	if len(file.Services) == 0 {
		t.Fatal("в compose.yaml нет сервисов")
	}
	return file.Services
}

func readText(t *testing.T, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, rel))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// Команда сида — одна точка правды: apps/web/scripts/stand-seed.sh (exec — сид одним процессом Node). Её вызывают CMD
// образа web-stand (с --if-empty), compose (без своей command) и senim reseed; prisma.config.ts — тот же файл сида с тем же
// хуком. npm run и npx не годятся: каждый — лишний процесс Node в лимите памяти контейнера stand.
func TestSeedCommandOneSource(t *testing.T) {
	const standSeed = "node --import tsx --import ./scripts/server-only-hook.mjs prisma/seed.ts"
	var execs []string
	for line := range strings.SplitSeq(readText(t, "apps/web/scripts/stand-seed.sh"), "\n") {
		if strings.HasPrefix(line, "exec ") {
			execs = append(execs, line)
		}
	}
	if want := "exec " + standSeed + ` "$@"`; len(execs) != 1 || execs[0] != want {
		t.Fatalf("stand-seed.sh: нужна одна строка %q, есть %q", want, execs)
	}

	m := regexp.MustCompile(`(?m)^\s*seed:\s*"([^"]+)"`).FindStringSubmatch(readText(t, "apps/web/prisma.config.ts"))
	if m == nil {
		t.Fatal("prisma.config.ts: нет строки seed")
	}
	// prisma db seed запускает tsx, stand-seed.sh — node с загрузчиком tsx; дальше строки совпадают.
	if strings.TrimPrefix(m[1], "tsx ") != strings.TrimPrefix(standSeed, "node --import tsx ") {
		t.Fatalf("prisma.config.ts seed %q и stand-seed.sh %q запускают разное", m[1], standSeed)
	}

	dockerfile := readText(t, "apps/web/Dockerfile")
	_, stage, ok := strings.Cut(dockerfile, "\nFROM deps AS stand\n")
	if !ok {
		t.Fatal("Dockerfile: нет стадии stand")
	}
	if next := strings.Index(stage, "\nFROM "); next >= 0 {
		stage = stage[:next]
	}
	const cmd = `CMD ["sh", "scripts/stand-seed.sh", "--if-empty"]`
	if !strings.Contains(stage, "\n"+cmd+"\n") {
		t.Fatalf("Dockerfile, стадия stand: нужна строка %s", cmd)
	}

	stand, ok := readCompose(t)["stand"]
	if !ok {
		t.Fatal("compose.yaml: нет сервиса stand")
	}
	if stand.Command != nil {
		t.Fatalf("compose.yaml: у stand своя command %v — сид берётся из CMD образа web-stand", stand.Command)
	}

	senim := readText(t, "deploy/vps/senim")
	if !strings.Contains(senim, " stand sh scripts/stand-seed.sh ") {
		t.Fatal("senim reseed: нужен запуск stand sh scripts/stand-seed.sh")
	}
	for _, rel := range []string{"deploy/vps/senim", "deploy/vps/compose.yaml"} {
		for line := range strings.SplitSeq(readText(t, rel), "\n") {
			if strings.Contains(line, "prisma/seed.ts") && !strings.HasPrefix(strings.TrimSpace(line), "#") {
				t.Errorf("%s: строка сида мимо stand-seed.sh: %s", rel, strings.TrimSpace(line))
			}
		}
	}
}

// mebibytes — значение mem_limit compose (512m, 1g, 1024k) в MiB.
func mebibytes(t *testing.T, service, v string) int {
	t.Helper()
	m := regexp.MustCompile(`^(\d+)([kmg])$`).FindStringSubmatch(strings.ToLower(v))
	if m == nil {
		t.Fatalf("%s: mem_limit %q — нужно число с k, m или g", service, v)
	}
	n, err := strconv.Atoi(m[1])
	if err != nil {
		t.Fatal(err)
	}
	switch m[2] {
	case "k":
		return n / 1024
	case "g":
		return n * 1024
	}
	return n
}

// Бюджет памяти стенда (CLAUDE.md, профиль core ≤ 3 ГБ): у каждого сервиса mem_limit; сумма долгоживущих и разового stand
// (сид идёт при работающем стенде) — не больше 3072 MiB. Миграции завершаются до web и stand и в сумму не входят.
func TestMemoryBudget(t *testing.T) {
	const budget = 3072
	sum := 0
	for name, svc := range readCompose(t) {
		if svc.MemLimit == "" {
			t.Errorf("%s: нет mem_limit", name)
			continue
		}
		mib := mebibytes(t, name, svc.MemLimit)
		if svc.Restart == "unless-stopped" || name == "stand" {
			sum += mib
		}
	}
	if sum > budget {
		t.Fatalf("сумма mem_limit долгоживущих сервисов и stand — %d MiB, бюджет %d", sum, budget)
	}
	t.Logf("сумма mem_limit: %d MiB из %d", sum, budget)
}
