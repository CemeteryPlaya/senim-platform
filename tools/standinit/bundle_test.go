package main

import (
	"flag"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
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

// updateGolden переписывает testdata/stand-render.golden. Эталон снят с compose.yaml до раскладки комплекта на общий файл
// и файл режима (21.12.2026): он держит живой стенд. Обновлять — только вместе с намеренным изменением стенда.
var updateGolden = flag.Bool("update", false, "переписать testdata/stand-render.golden")

// yamlMap — разобранный YAML без схемы; якоря и «<<» разворачивает yaml.v3.
type yamlMap = map[string]any

// parseCompose — один файл комплекта: ключи верхнего уровня и сервисы.
func parseCompose(t *testing.T, name string) (top, services yamlMap) {
	t.Helper()
	if err := yaml.Unmarshal([]byte(readText(t, "deploy/vps/"+name)), &top); err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	services, ok := top["services"].(yamlMap)
	if !ok || len(services) == 0 {
		t.Fatalf("%s: нет сервисов", name)
	}
	return top, services
}

// mergeMode накладывает сервисы файла режима на сервисы compose.yaml. Разрешено только то, что docker compose сливает
// без своих правил: новый сервис — целиком, у общего сервиса — новые ключи environment. Остальное — ошибка, поэтому это
// слияние не расходится со слиянием docker compose.
func mergeMode(common, mode yamlMap) (yamlMap, error) {
	res := maps.Clone(common)
	for name, raw := range mode {
		overlay, ok := raw.(yamlMap)
		if !ok {
			return nil, fmt.Errorf("%s: сервис — не карта", name)
		}
		if _, ok := common[name]; !ok {
			res[name] = overlay
			continue
		}
		base, ok := common[name].(yamlMap)
		if !ok {
			return nil, fmt.Errorf("%s: сервис в compose.yaml — не карта", name)
		}
		svc, env := maps.Clone(base), yamlMap{}
		if v, ok := base["environment"]; ok {
			m, ok := v.(yamlMap)
			if !ok {
				return nil, fmt.Errorf("%s: environment в compose.yaml — не карта", name)
			}
			env = maps.Clone(m)
		}
		for key, v := range overlay {
			if key != "environment" {
				return nil, fmt.Errorf("%s: файл режима задаёт %s — у общего сервиса можно только добавить environment", name, key)
			}
			add, ok := v.(yamlMap)
			if !ok {
				return nil, fmt.Errorf("%s: environment в файле режима — не карта", name)
			}
			for k, value := range add {
				if _, dup := env[k]; dup {
					return nil, fmt.Errorf("%s: %s задан и в compose.yaml, и в файле режима", name, k)
				}
				env[k] = value
			}
		}
		svc["environment"] = env
		res[name] = svc
	}
	return res, nil
}

// readBundle — сервисы комплекта в режиме mode: compose.yaml и compose.<mode>.yaml, как их запускает senim.
func readBundle(t *testing.T, mode string) yamlMap {
	t.Helper()
	_, common := parseCompose(t, "compose.yaml")
	top, overlay := parseCompose(t, "compose."+mode+".yaml")
	for key := range top {
		if key != "services" && !strings.HasPrefix(key, "x-") {
			t.Fatalf("compose.%s.yaml: лишний ключ верхнего уровня %s — сети, тома и имя проекта задаёт compose.yaml", mode, key)
		}
	}
	res, err := mergeMode(common, overlay)
	if err != nil {
		t.Fatalf("compose.%s.yaml: %v", mode, err)
	}
	return res
}

func TestMergeModeRule(t *testing.T) {
	common := yamlMap{"web": yamlMap{"mem_limit": "1g", "environment": yamlMap{"A": "1"}}, "mesh": yamlMap{"mem_limit": "1g"}}
	got, err := mergeMode(common, yamlMap{
		"web":  yamlMap{"environment": yamlMap{"B": "2"}},
		"mesh": yamlMap{"environment": yamlMap{"C": "3"}},
		"seed": yamlMap{"volumes": []any{"x:/x"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := yamlMap{
		"web":  yamlMap{"mem_limit": "1g", "environment": yamlMap{"A": "1", "B": "2"}},
		"mesh": yamlMap{"mem_limit": "1g", "environment": yamlMap{"C": "3"}},
		"seed": yamlMap{"volumes": []any{"x:/x"}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("слияние: %v, ожидалось %v", got, want)
	}
	for name, overlay := range map[string]yamlMap{
		"тома":               {"volumes": []any{"x:/x"}},
		"зависимости":        {"depends_on": yamlMap{}},
		"лимит":              {"mem_limit": "2g"},
		"тот же ключ":        {"environment": yamlMap{"A": "2"}},
		"environment-список": {"environment": []any{"B=2"}},
	} {
		if _, err := mergeMode(common, yamlMap{"web": overlay}); err == nil {
			t.Errorf("%s: слияние прошло, ожидалась ошибка", name)
		}
	}
}

// Общий файл — без стенда: он же идёт в боевой режим (спека 2026-12-17-prod-launch-design.md, 4.1).
func TestCommonComposeHasNoStand(t *testing.T) {
	_, common := parseCompose(t, "compose.yaml")
	if _, ok := common["stand"]; ok {
		t.Error("compose.yaml: сервис stand — место в compose.stand.yaml")
	}
	for name, raw := range common {
		env, _ := raw.(yamlMap)["environment"].(yamlMap)
		for key, v := range env {
			limit := strings.HasPrefix(key, "IDENTITY_") && (strings.HasSuffix(key, "_LIMIT") || strings.HasSuffix(key, "_COOLDOWN"))
			if key == "APP_ENV" || strings.HasPrefix(key, "STAND_") || v == "mock" || limit {
				t.Errorf("compose.yaml: %s.%s — ключ стенда, место в compose.stand.yaml", name, key)
			}
		}
	}
}

// Обновление живого стенда (senim install и up) не меняет у его контейнеров окружение, тома, лимиты памяти, зависимости и
// профили: рендер комплекта в режиме stand совпадает с эталоном. Значения — как в файлах, ${…} не подставлены.
func TestStandRenderMatchesGolden(t *testing.T) {
	render := map[string]yamlMap{}
	for name, raw := range readBundle(t, "stand") {
		svc, ok := raw.(yamlMap)
		if !ok {
			t.Fatalf("%s: сервис — не карта", name)
		}
		render[name] = yamlMap{}
		for _, key := range []string{"environment", "volumes", "mem_limit", "depends_on", "profiles"} {
			if v, ok := svc[key]; ok {
				render[name][key] = v
			}
		}
	}
	got, err := yaml.Marshal(render)
	if err != nil {
		t.Fatal(err)
	}
	const golden = "testdata/stand-render.golden"
	if *updateGolden {
		if err := os.WriteFile(golden, got, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatalf("рендер стенда разошёлся с %s\n--- есть\n%s\n--- эталон\n%s", golden, got, want)
	}
}

// Сид stand работает в окружении web: якоря YAML между файлами не работают, поэтому окружение и тома повторены в
// compose.stand.yaml, и новый ключ web легко забыть у stand.
func TestStandEnvIsWebEnv(t *testing.T) {
	services := readBundle(t, "stand")
	web, stand := services["web"].(yamlMap), services["stand"].(yamlMap)
	want := maps.Clone(web["environment"].(yamlMap))
	want["NODE_OPTIONS"] = "--max-old-space-size=384"
	if !reflect.DeepEqual(stand["environment"], want) {
		t.Errorf("окружение stand: %v, у web (и NODE_OPTIONS): %v", stand["environment"], want)
	}
	if !reflect.DeepEqual(stand["volumes"], web["volumes"]) {
		t.Errorf("тома stand: %v, у web: %v", stand["volumes"], web["volumes"])
	}
}

// readCompose — те же сервисы, что readBundle, с типами.
func readCompose(t *testing.T, mode string) map[string]composeService {
	t.Helper()
	b, err := yaml.Marshal(readBundle(t, mode))
	if err != nil {
		t.Fatal(err)
	}
	var services map[string]composeService
	if err := yaml.Unmarshal(b, &services); err != nil {
		t.Fatal(err)
	}
	return services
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

	stand, ok := readCompose(t, "stand")["stand"]
	if !ok {
		t.Fatal("compose.stand.yaml: нет сервиса stand")
	}
	if stand.Command != nil {
		t.Fatalf("compose.stand.yaml: у stand своя command %v — сид берётся из CMD образа web-stand", stand.Command)
	}

	senim := readText(t, "deploy/vps/senim")
	if !strings.Contains(senim, " stand sh scripts/stand-seed.sh ") {
		t.Fatal("senim reseed: нужен запуск stand sh scripts/stand-seed.sh")
	}
	for _, rel := range []string{"deploy/vps/senim", "deploy/vps/compose.yaml", "deploy/vps/compose.stand.yaml"} {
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
	for name, svc := range readCompose(t, "stand") {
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
