import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { ru } from "@/i18n/ru";
import { DEFAULT_FURNITURE_TYPES, SEGMENT_NAMES } from "@/verticals/furniture";
import { freshPhone, loginV2, open, passOnboarding } from "./support";

/**
 * Заявка покупателя в новом интерфейсе: «Мои заявки» и мастер из пяти шагов. Новый покупатель (номер каждый раз новый;
 * ФИО и ИИН заявке не нужны — их спрашивают при заключении оферты) создаёт заявку от главной: ошибки у полей, двойной
 * «Дальше», фото, «Назад» и перезагрузка без потери ввода, возврат к черновику из «Моих заявок», двойная отправка — одна
 * заявка. Прямая заявка — из профиля мастера (`?executor=<номер>`); её можно показать всем. Черновик удаляется, отменённая
 * заявка отправляется заново. Данные базы e2e не пересеваются; подписи — только из ru; на каждом
 * экране один `<h1>` и не больше одного главного действия.
 */

const list = ru.app.requests.list;
const w = ru.app.requests.wizard;
const v = ru.requests.validation;
const step = ru.app.kit.wizard.step;
const KITCHEN = DEFAULT_FURNITURE_TYPES[0].name;
/** Фото помещения — настоящий JPEG (сервер проверяет формат), без файла в репозитории. */
const photo = async () => ({
  name: "kitchen.jpg",
  mimeType: "image/jpeg",
  buffer: await sharp({ create: { width: 640, height: 480, channels: 3, background: "#c8b49a" } }).jpeg().toBuffer(),
});

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function expectScreenRules(page: Page) {
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
}

/** Новый покупатель после входа и первых шагов — у себя на главной. */
async function newBuyer(page: Page) {
  await loginV2(page, freshPhone().typed);
  await passOnboarding(page);
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("новый покупатель: заявка от главной до «Моих заявок» — ошибки у полей, фото, черновик, одна отправка", async ({ page }) => {
  await newBuyer(page);

  // Пустой список учит, зачем раздел, и предлагает одно действие.
  await open(page, "/requests");
  await expect(heading(page, list.title)).toBeVisible();
  await expect(page.getByText(list.emptyTitle)).toBeVisible();
  await expectScreenRules(page);

  // С главной — в мастер.
  await open(page, "/");
  await page.locator('main a[href="/requests/new"]').first().click();
  await expect(heading(page, w.start.title)).toBeVisible();
  await expect(page.getByText(step(1, 5))).toBeVisible();
  await expectScreenRules(page);

  // Шаг 1: без выбора — ошибка у поля, запрос не уходит; двойной «Дальше» — один черновик.
  await button(page, w.next).click();
  await expect(page.getByText(v.typeRequired)).toBeVisible();
  await page.getByText(KITCHEN, { exact: true }).click();
  await button(page, w.next).dblclick();
  await page.waitForURL(/step=segment/);
  const draftId = new URL(page.url()).searchParams.get("draft");
  expect(draftId).toBeTruthy();

  // Шаг 2: уровень.
  await expect(page.getByText(step(2, 5))).toBeVisible();
  await expect(heading(page, w.segment.title)).toBeVisible();
  await button(page, w.next).click();
  await expect(page.getByText(v.segmentRequired)).toBeVisible();
  await page.getByText(SEGMENT_NAMES.COMFORT, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);

  // Шаг 3: фото и описание.
  await expect(heading(page, w.room.title)).toBeVisible();
  // Выбор из галереи; рядом — «Снять на камеру» (второе поле файла, с capture).
  await page.locator('input[type="file"]:not([capture]):not([accept*="application/pdf"])').setInputFiles(await photo());
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByText(ru.app.kit.uploader.counter(1, 10))).toBeVisible();
  await page.getByLabel(w.room.description).fill("Кухня до потолка, нужна посудомойка");
  // Перезагрузка до «Дальше»: описание и фото на месте.
  await page.reload();
  await expect(page.getByLabel(w.room.description)).toHaveValue("Кухня до потолка, нужна посудомойка");
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1);

  // «‹ Уровень» с шага фото сохраняет шаг: вернувшись, фото и описание на месте.
  await page.getByRole("link", { name: `${ru.app.kit.back}: ${w.steps[1]}` }).click();
  await page.waitForURL(/step=segment/);
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1);
  await expect(page.getByLabel(w.room.description)).toHaveValue("Кухня до потолка, нужна посудомойка");
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);

  // Шаг 4 (ADR-016): только город и дата; введённый, но не отправленный город переживает «Назад».
  await expect(heading(page, w.place.title)).toBeVisible();
  // Город выбирает человек: подставленного нет.
  await expect(page.getByLabel(w.place.city, { exact: true })).toHaveValue("");
  // «Назад» браузера: описание и одно фото, а не два.
  await page.goBack();
  await expect(heading(page, w.room.title)).toBeVisible();
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1);
  await expect(page.getByLabel(w.room.description)).toHaveValue("Кухня до потолка, нужна посудомойка");
  await button(page, w.next).click();
  await expect(heading(page, w.place.title)).toBeVisible();
  await page.getByLabel(w.place.city, { exact: true }).fill("Караганда");
  await page.getByRole("link", { name: `${ru.app.kit.back}: ${w.steps[2]}` }).click();
  await page.waitForURL(/step=room/);
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1);
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);
  await expect(page.getByLabel(w.place.city, { exact: true })).toHaveValue("Караганда");

  // Ошибка у поля (словами v2); полей адреса, района, ЖК и точки на шаге нет.
  await page.getByLabel(w.place.city, { exact: true }).fill("");
  await button(page, w.next).click();
  await expect(page.getByText(v.cityRequired)).toBeVisible();
  await expect(page.getByLabel(ru.app.deal.address.field)).toHaveCount(0);
  await page.getByLabel(w.place.city, { exact: true }).fill("Астана");
  await button(page, w.next).click();
  await page.waitForURL(/step=send/);

  // Шаг 5: сводка.
  await expect(heading(page, w.send.title)).toBeVisible();
  await expect(page.getByText(step(5, 5))).toBeVisible();
  const summary = page.locator("main");
  // Заголовок сводки — только для диктора (sr-only): есть в разметке, на экране его называет заголовок шага.
  await expect(summary.getByRole("heading", { level: 2, name: w.send.summaryTitle })).toHaveCount(1);
  await expect(summary).toContainText(KITCHEN);
  await expect(summary).toContainText(SEGMENT_NAMES.COMFORT);
  await expect(summary).toContainText(w.send.photosCount(1));
  await expect(summary).toContainText("Астана");
  // «Не указано» — строкой на шаг: стиль и размеры, дата.
  await expect(summary.locator('a[href*="step=place"]').filter({ hasText: w.send.missing.label })).toHaveCount(1);
  await expect(summary.locator('a[href*="step=start"]').filter({ hasText: w.send.missing.label })).toHaveCount(1);
  await expectScreenRules(page);

  // «Мои заявки»: черновик ведёт обратно в мастер на свой шаг.
  await open(page, "/requests");
  const draftRow = page.locator(`a[href="/requests/new?draft=${draftId}"]`);
  await expect(draftRow).toContainText(ru.app.requests.state.draft);
  await expect(draftRow).toContainText(list.draftProgress(4, 5));
  await draftRow.click();
  await expect(heading(page, w.send.title)).toBeVisible();

  // Дополнил пройденный шаг и ушёл без «Дальше» — черновик открывается на нём с правкой, а не на проверке без неё.
  const extended = "Кухня до потолка, нужна посудомойка и остров";
  await summary.locator('a[href*="step=room"]').first().click();
  await page.getByLabel(w.room.description).fill(extended);
  await open(page, "/requests");
  await draftRow.click();
  await page.waitForURL(/step=room/);
  await expect(page.getByLabel(w.room.description)).toHaveValue(extended);
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1);
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);
  await button(page, w.next).click();
  await page.waitForURL(/step=send/);
  await expect(heading(page, w.send.title)).toBeVisible();
  await expect(summary).toContainText(extended);

  // Двойная отправка — одна заявка; дальше — её карточка с отметкой «отправлена».
  await button(page, w.submit).dblclick();
  await page.waitForURL(new RegExp(`/requests/${draftId}\\?sent=1`));

  await open(page, "/requests");
  const sent = page.locator(`a[href="/requests/${draftId}"]`);
  await expect(sent).toHaveCount(1);
  await expect(sent).toContainText(ru.app.requests.state.waiting);
  await expect(page.locator('a[href^="/requests/new?draft="]')).toHaveCount(0);
});

test("прямая заявка из профиля мастера: «Заявка для: Исполнитель №N» на каждом шаге, отправка одному мастеру", async ({ page }) => {
  await newBuyer(page);

  await open(page, "/catalog");
  await page.locator('main a[href^="/executors/"]').first().click();
  await page.waitForURL(/\/executors\/\d+/);
  const publicNumber = Number(new URL(page.url()).pathname.split("/").pop());
  await page.getByRole("link", { name: ru.app.guest.executor.action }).click();
  await page.waitForURL(new RegExp(`/requests/new\\?executor=${publicNumber}`));

  const forWhom = w.directFor(ru.common.executorLabel(publicNumber));
  await expect(page.getByText(forWhom)).toBeVisible();
  // «Назад» с первого шага — в профиль этого мастера.
  await expect(page.getByRole("link", { name: `${ru.app.kit.back}: ${ru.common.executorLabel(publicNumber)}` })).toHaveAttribute(
    "href",
    `/executors/${publicNumber}`,
  );
  await page.getByText(KITCHEN, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=segment/);
  await expect(page.getByText(forWhom)).toBeVisible();
  await expect(page.getByText(w.segment.leadDirect(ru.common.executorLabel(publicNumber)))).toBeVisible();
  // Уровень уже выбран — уровень мастера.
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);
  // Показать заявку всем можно, но необязательно.
  await expect(button(page, w.place.toAll.action)).toBeVisible();
  await page.getByLabel(w.place.city, { exact: true }).fill("Алматы");
  await button(page, w.next).click();
  await page.waitForURL(/step=send/);
  await expect(page.getByText(w.send.footnoteDirect(ru.common.executorLabel(publicNumber)))).toBeVisible();
  await button(page, w.submitDirect).click();
  await page.waitForURL(/\/requests\/[^/?]+\?sent=1/);
});

test("прямая заявка в другой город: предупреждение, «Показать заявку всем мастерам»; черновик удаляется", async ({ page }) => {
  await newBuyer(page);
  await open(page, "/catalog");
  const publicNumber = (await page.locator('main a[href^="/executors/"]').first().getAttribute("href"))?.split(/[/?]/)[2] ?? "";
  await open(page, `/requests/new?executor=${publicNumber}`);
  await page.getByText(KITCHEN, { exact: true }).click();
  for (const next of [/step=segment/, /step=room/, /step=place/]) {
    await button(page, w.next).click();
    await page.waitForURL(next);
  }
  // Такого города нет ни у одного мастера.
  await page.getByLabel(w.place.city, { exact: true }).fill("Аркалык");
  await expect(page.getByText(w.place.toAll.advice)).toBeVisible();
  await button(page, w.place.toAll.action).click();
  await expect(page.getByText(w.place.toAll.done)).toBeFocused();
  await expect(page.getByText(w.directFor(ru.common.executorLabel(Number(publicNumber))))).toHaveCount(0);
  await button(page, w.next).click();
  await page.waitForURL(/step=send/);
  await expect(button(page, w.submit)).toBeVisible();
  const draftUrl = page.url();

  await button(page, w.remove.action).click();
  const dialog = page.getByRole("dialog", { name: w.remove.title });
  await expect(dialog.getByRole("button", { name: w.remove.keep })).toBeFocused();
  await dialog.getByRole("button", { name: w.remove.action, exact: true }).click();
  await page.waitForURL(/\/requests$/);
  await expect(page.getByText(list.emptyTitle)).toBeVisible();

  // Карточка удалённого черновика («назад» браузера) ведёт в «Мои заявки»: отменённой заявкой он не был.
  const draftId = new URL(draftUrl).searchParams.get("draft");
  await open(page, `/requests/${draftId}`);
  await page.waitForURL(/\/requests$/);
  await expect(page.getByText(list.emptyTitle)).toBeVisible();
});

test("отменённая заявка: «Отправить заново с изменениями» — черновик с прежними ответами на проверке", async ({ page }) => {
  const card = ru.app.requestCard;
  await newBuyer(page);
  await open(page, "/requests/new");
  await page.getByText(KITCHEN, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=segment/);
  await page.getByText(SEGMENT_NAMES.COMFORT, { exact: true }).click();
  await button(page, w.next).click();
  await page.waitForURL(/step=room/);
  await page.locator('input[type="file"]:not([capture]):not([accept*="application/pdf"])').setInputFiles(await photo());
  await expect(page.getByText(ru.app.kit.uploader.done)).toHaveCount(1, { timeout: 30_000 });
  await button(page, w.next).click();
  await page.waitForURL(/step=place/);
  await page.getByLabel(w.place.city, { exact: true }).fill("Аркалык");
  await button(page, w.next).click();
  await page.waitForURL(/step=send/);
  await button(page, w.submit).click();
  await page.waitForURL(/\?sent=1/);

  await page.getByRole("button", { name: card.actions.menu }).click();
  await page.getByText(card.actions.cancel, { exact: true }).first().click();
  await page.getByRole("dialog", { name: card.actions.cancelTitle }).getByRole("button", { name: card.actions.cancel, exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: card.now.cancelled.title })).toBeVisible();
  await expectScreenRules(page);

  await button(page, card.now.cancelled.action).dblclick();
  await page.waitForURL(/\/requests\/new\?draft=[^&]+&repeated=1/);
  await expect(heading(page, w.send.title)).toBeVisible();
  await expect(page.getByText(w.repeated.title)).toBeVisible();
  await expect(page.locator("main")).toContainText("Аркалык");
  await expect(page.locator("main")).toContainText(w.send.photosCount(1));
  // Двойное нажатие — один черновик; отменённая заявка осталась.
  await open(page, "/requests");
  await expect(page.locator('a[href^="/requests/new?draft="]')).toHaveCount(1);
  await expect(page.locator("main")).toContainText(ru.app.requests.state.cancelled);
  // Вернулся на карточку и нажал снова — тот же черновик.
  await page.locator('main a[href^="/requests/"]:not([href^="/requests/new"])').filter({ hasText: ru.app.requests.state.cancelled }).click();
  await button(page, card.now.cancelled.action).click();
  await page.waitForURL(/\/requests\/new\?draft=[^&]+&repeated=1/);
  await open(page, "/requests");
  await expect(page.locator('a[href^="/requests/new?draft="]')).toHaveCount(1);
});

test("несуществующий номер мастера и чужой черновик — «Страница не найдена»", async ({ page }) => {
  await newBuyer(page);
  await open(page, "/requests/new?executor=999999999");
  await expect(heading(page, ru.app.shell.notFoundTitle)).toBeVisible();
  await open(page, "/requests/new?draft=no-such-draft");
  await expect(heading(page, ru.app.shell.notFoundTitle)).toBeVisible();
});
