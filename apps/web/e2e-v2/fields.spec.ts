import axe from "axe-core";
import { expect, test, type Page } from "@playwright/test";
import { formatDay } from "@/kit/calendar";
import { ru } from "@/i18n/ru";
import { addDays, todayAstana } from "@/platform/astana";
import { OPERATOR, OPERATOR_TOTP_SECRET } from "@/seed/data";
import { SEGMENT_NAMES } from "@/verticals/furniture";
import { passOperatorTotpV2 } from "./operator-support";
import { freshPhone, loginV2, open, passOnboarding } from "./support";

/**
 * Свои поля выбора в настоящем браузере: список, дата и город (`Select`, `DateField`, `CityField`). Здесь — то, чего не видит
 * jsdom: переход по Tab, шторка на телефоне 320 px и при шрифте 200 %, путь заявки от выбора до «Проверьте» и фильтры оператора.
 */

const w = ru.app.requests.wizard;
const v = ru.requests.validation;
const kit = ru.app.kit;
const f = kit.showcase.fields;
const audit = ru.app.operatorDeals.audit;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) => page.locator(`[data-field="${name}"]`);
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });

async function expectAccessible(page: Page, state: string): Promise<void> {
  // Через evaluate, а не тегом script: политика страницы чужие скрипты не пускает.
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const { axe: run } = window as unknown as { axe: typeof import("axe-core") };
    const result = await run.run(document);
    return result.violations.map((x) => `${x.id}: ${x.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  });
  expect(violations, state).toEqual([]);
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Новый покупатель на шаге «Где и когда?»; возвращает вид мебели, выбранный из списка. */
async function wizardToPlace(page: Page): Promise<string> {
  await page.context().clearCookies();
  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
  await open(page, "/requests/new");

  await page.getByText(w.start.other, { exact: true }).click();
  await field(page, "furnitureTypeOther").click();
  const types = dialog(page, w.start.otherLabel);
  await expect(types).toBeVisible();
  const kind = types.getByRole("option").first();
  const chosen = (await kind.textContent()) ?? "";
  await kind.click();
  await expect(types).toBeHidden();
  await expect(field(page, "furnitureTypeOther")).toHaveText(chosen);
  await expect(field(page, "furnitureTypeOther")).toBeFocused();
  await button(page, w.next).click();

  await page.waitForURL(/step=segment/);
  await page.getByText(SEGMENT_NAMES.COMFORT, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);
  return chosen;
}

test.describe("телефон", () => {
  test.skip(({ isMobile }) => !isMobile, "только проект mobile");

  test("заявка: вид мебели из списка, город по буквам, дата в шторке — всё дошло до «Проверьте»", async ({ page }) => {
    const chosen = await wizardToPlace(page);

    // Пустой город: ошибка у поля, выбор подсказки её снимает.
    await button(page, w.next).click();
    await expect(page.getByText(v.cityRequired)).toBeVisible();
    await page.getByLabel(w.place.city, { exact: true }).pressSequentially("кос");
    await page.getByRole("option", { name: "Костанай" }).click();
    await expect(page.getByLabel(w.place.city, { exact: true })).toHaveValue("Костанай");
    await expect(page.getByText(v.cityRequired)).toHaveCount(0);

    // Прошлый месяц закрыт, следующий — открыт; выбран день через месяц.
    await field(page, "desiredDate").click();
    const calendar = dialog(page, w.place.date);
    await expect(calendar.getByRole("button", { name: kit.calendar.prevMonth })).toHaveAttribute("aria-disabled", "true");
    const today = todayAstana();
    const day = formatDay(`${addDays(`${today.slice(0, 8)}01`, 32).slice(0, 8)}15`);
    await calendar.getByRole("button", { name: kit.calendar.nextMonth }).click();
    await calendar.getByRole("button", { name: new RegExp(`^${day}`) }).click();
    await expect(calendar).toBeHidden();
    await expect(field(page, "desiredDate")).toHaveText(day);
    await button(page, w.next).click();

    await page.waitForURL(/step=send/);
    for (const text of [chosen, "Костанай", day]) await expect(page.locator("main")).toContainText(text);
  });

  test("календарь на узком экране и при шрифте 200%: стрелки и «Сегодня» на виду, прокрутки вбок нет", async ({ page }) => {
    await wizardToPlace(page);
    const calendar = dialog(page, w.place.date);
    for (const { width, height, font } of [
      { width: 320, height: 640, font: 100 },
      { width: 360, height: 600, font: 100 },
      { width: 320, height: 640, font: 200 },
    ]) {
      await test.step(`${width} × ${height}, шрифт ${font}%`, async () => {
        await page.setViewportSize({ width, height });
        if (font !== 100) {
          await page.addStyleTag({ content: `html{font-size:${font}%}` });
          await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${(16 * font) / 100}px`);
        }
        await field(page, "desiredDate").click();
        for (const name of [kit.calendar.prevMonth, kit.calendar.nextMonth, kit.calendar.today]) {
          await expect(calendar.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 0.99 });
        }
        // Фокус — на сегодняшнем дне, и он прокручен в видимую часть сетки.
        await expect(calendar.locator('[aria-current="date"]')).toBeFocused();
        await expect(calendar.locator('[aria-current="date"]')).toBeInViewport();
        const grid = await calendar.getByRole("grid").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
        expect(grid.scroll, "сетка шире шторки").toBeLessThanOrEqual(grid.client);
        const sheet = await calendar.evaluate((el) => {
          const { left, right } = el.getBoundingClientRect();
          return { left, right, client: document.documentElement.clientWidth };
        });
        expect(sheet.left, "шторка ушла за левый край").toBeGreaterThanOrEqual(0);
        expect(sheet.right, "шторка ушла за правый край").toBeLessThanOrEqual(sheet.client);
        expect(await noSideScroll(page), "страница шире экрана").toBe(true);
        await page.keyboard.press("Escape");
        await expect(calendar).toBeHidden();
      });
    }
  });
});

test.describe("компьютер", () => {
  test.skip(({ isMobile }) => Boolean(isMobile), "только проект desktop");

  test("Tab из списка ведёт на следующее поле, а не в начало окна", async ({ page }) => {
    await open(page, "/ui-kit");
    await field(page, "select-empty").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option", { name: f.selectOptions[0].label })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(field(page, "select-empty")).toHaveAttribute("aria-expanded", "false");
    await expect(field(page, "select-filled")).toBeFocused();
  });

  test("журнал: период выбирается календарём, «Сбросить» очищает поля", async ({ page, context }) => {
    // Второй шаг входа ждёт нового кода, если этот уже занят другим сценарием.
    test.setTimeout(150_000);
    await context.clearCookies();
    await loginV2(page, OPERATOR.phone);
    await passOperatorTotpV2(page, OPERATOR_TOTP_SECRET);
    await open(page, "/operator/audit");
    await page.locator("summary").filter({ hasText: audit.filters }).click();

    const today = todayAstana();
    await field(page, "from").click();
    await dialog(page, audit.from).getByRole("button", { name: kit.calendar.today, exact: true }).click();
    await expect(field(page, "from")).toHaveText(formatDay(today));
    await button(page, audit.apply).click();
    await page.waitForURL((url) => url.searchParams.get("from") === today);
    await expect(field(page, "from")).toHaveText(formatDay(today));

    await page.getByRole("link", { name: audit.reset }).click();
    await page.waitForURL((url) => url.search === "");
    await expect(field(page, "from")).toHaveText(kit.calendar.placeholder);
    await expect(page.locator('input[name="from"]')).toHaveValue("");
  });
});

test("открытые список и календарь: axe нарушений не находит", async ({ page }) => {
  await open(page, "/ui-kit");
  await field(page, "select-filled").click();
  await expect(page.getByRole("listbox", { name: f.selectLabel })).toBeVisible();
  await expectAccessible(page, "список");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox", { name: f.selectLabel })).toBeHidden();
  await field(page, "date-filled").click();
  await expect(page.getByRole("grid")).toBeVisible();
  await expectAccessible(page, "календарь");
});
