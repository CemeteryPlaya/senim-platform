import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SCENARIO_IDS } from "@/modules/guides";
import { PENDING_TARGETS, SCENARIOS, scenarioTargets } from "./scenarios";

/**
 * Таблица сценариев подсказок (спека 2026-12-15, §4.2, §4.3) и цели на разметке: у каждой цели есть хотя бы один
 * `data-guide="<цель>"` в `src/app` или `src/kit` (витрина `/ui-kit` не считается — там образцы, а не экраны).
 */

const SRC = fileURLToPath(new URL("../../../", import.meta.url));
const UI_KIT = path.join(SRC, "app", "(app)", "ui-kit");

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (full === UI_KIT) continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
}

/** Файлы экранов и kit (без тестов и `/ui-kit`) с путями от `src/` через «/». */
const FILES = (() => {
  const all: string[] = [];
  walk(path.join(SRC, "app"), all);
  walk(path.join(SRC, "kit"), all);
  return all.map((full) => ({ rel: path.relative(SRC, full).split(path.sep).join("/"), text: readFileSync(full, "utf8") }));
})();

/**
 * Файлы, где на разметке стоит цель: `data-guide="<цель>"`, условно — `data-guide={… "<цель>" …}`, или проп `guide`
 * компонента kit, который кладёт его в `data-guide` (`guide="<цель>"`, `guide: "<цель>"`).
 */
const targetPattern = (target: string) => new RegExp(String.raw`\b(?:data-)?guide(?:=\{[^}\n]*|=|: )"${target}"`);
const filesWith = (target: string) => FILES.filter((f) => targetPattern(target).test(f.text)).map((f) => f.rel);

describe("сценарии подсказок", () => {
  it("9 сценариев, id совпадают с перечнем ключей", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([...SCENARIO_IDS]);
  });

  it("роль: CLIENT у buyer-*, EXECUTOR у master-*", () => {
    for (const s of SCENARIOS) expect(s.role, s.id).toBe(s.id.startsWith("buyer-") ? "CLIENT" : "EXECUTOR");
    expect(SCENARIOS.every((s) => s.id.startsWith("buyer-") || s.id.startsWith("master-"))).toBe(true);
  });

  it("у каждого 1–3 шага, у шага есть цель, заголовок и текст; цели в сценарии не повторяются", () => {
    for (const s of SCENARIOS) {
      expect(s.steps.length, s.id).toBeGreaterThanOrEqual(1);
      expect(s.steps.length, s.id).toBeLessThanOrEqual(3);
      for (const step of s.steps) {
        expect(step.target, s.id).toMatch(/^[a-z][a-z-]*$/);
        expect(step.title.length, s.id).toBeGreaterThan(0);
        expect(step.body.length, s.id).toBeGreaterThan(0);
      }
      expect(new Set(s.steps.map((step) => step.target)).size, s.id).toBe(s.steps.length);
    }
  });

  it("цель на разметке: атрибут, условный атрибут и проп guide; похожие имена и другие строки не в счёт", () => {
    const re = targetPattern("deal-now");
    for (const yes of ['data-guide="deal-now"', 'data-guide={on ? "deal-now" : undefined}', 'guide="deal-now"', 'back={{ ...b, guide: "deal-now" }}']) expect(re.test(yes), yes).toBe(true);
    for (const no of ['data-guide="deal-now-extra"', 'title="deal-now"', 'data-guide={x}\nconst s = "deal-now"', 'guided="deal-now"']) expect(re.test(no), no).toBe(false);
  });

  it("обход видит экраны и kit, а не пустое множество", () => {
    expect(FILES.length).toBeGreaterThan(100);
    expect(FILES.some((f) => f.rel.startsWith("app/(app)/ui-kit/"))).toBe(false);
  });

  it("у каждой цели есть data-guide на разметке (кроме PENDING_TARGETS — их ставят B4 и B5)", () => {
    const missing = scenarioTargets().filter((target) => !PENDING_TARGETS.includes(target) && filesWith(target).length === 0);
    expect(missing, "цель без data-guide в src/app или src/kit").toEqual([]);
  });

  it("PENDING_TARGETS: нет лишних — только цели сценариев и только те, которых на разметке ещё нет", () => {
    const targets = scenarioTargets();
    for (const target of PENDING_TARGETS) {
      expect(targets, `${target}: не цель сценария`).toContain(target);
      expect(filesWith(target), `${target}: уже на разметке — убрать из PENDING_TARGETS`).toEqual([]);
    }
    expect(new Set(PENDING_TARGETS).size).toBe(PENDING_TARGETS.length);
  });

  it("цель how-it-works — только на кнопке «Как это работает» (оболочка и строка «Назад»), не в HelpBlock", () => {
    expect(filesWith("how-it-works")).toEqual(["app/(app)/_guides/HowItWorksButton.tsx"]);
    const helpBlock = FILES.find((f) => f.rel === "kit/HelpBlock.tsx");
    expect(helpBlock?.text).not.toContain("data-guide");
  });
});
