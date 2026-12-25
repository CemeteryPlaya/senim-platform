import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { ru } from "@/i18n/ru";
import { assertSafeDatabase } from "./safe-database";
import { freshPhone, loginV2, open, passOnboarding, userPhone } from "./support";

/**
 * Знакомство, подсказки на экране и готовность профиля (спека 2026-12-15, §4.1–4.5, §6). Остальные сценарии входят с
 * «Не показывать подсказки» (`loginV2`, R10); здесь — `guides: "on"`: отметки человека не трогаются.
 * - Покупатель — новый номер (без отметок): знакомство один раз; после «Назад» и перезагрузки его нет; подсказки главной
 *   при следующем открытии; запуск из листа «Как это работает»; «Не показывать подсказки» действует на другом экране.
 * - Мастер — засеянный Самат Беков (+7 700 000 02 08, одобрен, 2 работы из 3; в других сценариях не участвует). В начале
 *   его отметки удаляются, «О себе» очищается (готовность 60%); после заполнения «О себе» — 80%. В конце — прежние
 *   отметки с «Не показывать подсказки» и прежнее «О себе», даже если сценарий упал.
 * Подписи — только из ru.
 */

const g = ru.app.kit.guide;
const how = ru.app.guides;
const shell = ru.app.shell;
const buyer = ru.app.buyerGuides;
const master = ru.app.masterGuides;
const company = ru.app.masterCompany.company.form;

const SAMAT = "+77000000208";

/** «Шаг N из M» — по образцу из ru: номер шага и число шагов. */
const STEP = new RegExp(`^${g.step(111, 999).replace("111", "(\\d+)").replace("999", "(\\d+)")}$`);

/** Сколько ждать, чтобы убедиться, что окно не появилось: показ решается после загрузки и ленивого `import()`. */
const SETTLE_MS = 2_500;

/** Слой подсказки экрана (карточка «Шаг N из M»). */
const guideCard = (page: Page) => page.locator("[data-guide-card]");
const introDialog = (page: Page) => page.getByRole("dialog", { name: g.introLabel });

/** Пройти знакомство до конца: «Дальше» на каждой карточке, на последней — «Начать». */
async function walkIntro(page: Page, cards: readonly { title: string }[]): Promise<void> {
  const intro = introDialog(page);
  await expect(intro).toBeVisible();
  for (let i = 0; i < cards.length; i += 1) {
    await expect(intro.getByRole("heading", { name: cards[i].title })).toBeVisible();
    await expect(intro).toContainText(g.of(i + 1, cards.length));
    if (i < cards.length - 1) await intro.getByRole("button", { name: g.next, exact: true }).click();
  }
  await expect(intro.getByRole("button", { name: g.skip, exact: true })).toHaveCount(0);
  await intro.getByRole("button", { name: g.start, exact: true }).click();
  await expect(intro).toHaveCount(0);
}

/** Пройти подсказки экрана: «Дальше» до последнего шага, там «Понятно». Возвращает число шагов. */
async function walkGuide(page: Page): Promise<number> {
  const card = guideCard(page);
  await expect(card).toBeVisible();
  const caption = (await card.getByText(STEP).textContent()) ?? "";
  const total = Number(STEP.exec(caption)?.[2] ?? Number.NaN);
  expect(total).toBeGreaterThanOrEqual(1);
  for (let n = 1; n < total; n += 1) {
    await expect(card.getByText(g.step(n, total), { exact: true })).toBeVisible();
    await card.getByRole("button", { name: g.next, exact: true }).click();
  }
  await expect(card.getByText(g.step(total, total), { exact: true })).toBeVisible();
  await card.getByRole("button", { name: g.done, exact: true }).click();
  await expect(card).toHaveCount(0);
  return total;
}

/**
 * Клиентская часть страницы ожила: React гидратировал кнопку «Как это работает» (у узла есть внутренний ключ React). После
 * гидратации `GuideMount` уже решил, что показать, и начал `import()` слоя. Лист для проверки не открываем: открытое окно
 * само отменило бы автопоказ (`overlayOpen`) — получился бы ложный зелёный.
 */
async function waitHydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-guide="how-it-works"]');
    return button !== null && Object.keys(button).some((key) => key.startsWith("__reactFiber$"));
  });
}

/** Ни знакомства, ни подсказки: страница ожила, слой успел бы загрузиться, и за время показа окно не появилось. */
async function expectNothingShown(page: Page): Promise<void> {
  await waitHydrated(page);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(SETTLE_MS);
  await expect(introDialog(page)).toHaveCount(0);
  await expect(guideCard(page)).toHaveCount(0);
}

/** Открыть лист «Как это работает» кнопкой оболочки (шапка компьютера или строка заголовка вкладки на телефоне). */
async function openHowItWorks(page: Page) {
  await page.getByRole("button", { name: how.button, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: how.sheet.title });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("покупатель: знакомство один раз, подсказки главной, запуск из листа и «Не показывать подсказки»", async ({ page, context }) => {
  test.setTimeout(240_000);
  const phone = freshPhone().typed;
  await loginV2(page, phone, { guides: "on" });
  await passOnboarding(page, { name: "Айжан" });
  await expect(page).toHaveURL(/\/$/);

  // Первая главная — знакомство (подсказок экрана в эту загрузку нет: одно окно за открытие).
  await walkIntro(page, buyer.intro);
  await expect(guideCard(page)).toHaveCount(0);

  // Переход внутри приложения и «Назад» (кэш роутера несёт старые отметки): знакомства нет, а подсказки главной — есть.
  await page.getByRole("navigation").getByRole("link", { name: shell.nav.requests, exact: true }).first().click();
  await expect(page).toHaveURL(/\/requests$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  expect(await walkGuide(page)).toBeGreaterThanOrEqual(2);
  await expect(introDialog(page)).toHaveCount(0);

  // Отметки дошли до сервера; новая вкладка (своя память вкладки, та же сессия) берёт их с сервера: ни знакомства, ни подсказок.
  const buyerId = await userIdOf(phone);
  await expect.poll(() => marksOf(buyerId)).toEqual(expect.arrayContaining(["intro:CLIENT", "guide:buyer-home"]));
  const fresh = await context.newPage();
  await open(fresh, "/");
  await expectNothingShown(fresh);
  await fresh.close();

  // «Как это работает» → «Показать подсказки этого экрана»: те же подсказки снова, «Пропустить» закрывает все шаги.
  let sheet = await openHowItWorks(page);
  await sheet.getByRole("button", { name: how.sheet.screen, exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(guideCard(page).getByText(STEP)).toBeVisible();
  await guideCard(page).getByRole("button", { name: g.skip, exact: true }).click();
  await expect(guideCard(page)).toHaveCount(0);

  // «Не показывать подсказки»: пункт меняется на «Показывать подсказки снова» после ответа сервера.
  sheet = await openHowItWorks(page);
  await sheet.getByRole("button", { name: how.sheet.off, exact: true }).click();
  await expect(sheet.getByRole("button", { name: how.sheet.on, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Другой экран со сценарием (первый шаг заявки): цель подсказки на месте, а подсказки нет.
  await open(page, "/requests/new");
  await expect(page.locator('[data-guide="request-step"]')).toBeVisible();
  await expectNothingShown(page);
});

type SavedMaster = { userId: string; about: string; marks: string[] };

async function withDb<T>(run: (db: Client) => Promise<T>): Promise<T> {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("Задайте E2E_DATABASE_URL");
  assertSafeDatabase(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

/** Запомнить «О себе» и отметки Самата, удалить отметки и очистить «О себе» (пункт готовности не выполнен). */
async function resetSamat(): Promise<SavedMaster> {
  return withDb(async (db) => {
    const row = await db.query<{ id: string; about: string }>(
      `select u.id, p.about from "User" u join "ExecutorProfile" p on p."userId" = u.id where u.phone = $1`,
      [userPhone(SAMAT)],
    );
    const found = row.rows[0];
    if (!found) throw new Error(`В базе e2e нет мастера ${SAMAT}: нужен сид`);
    const marks = await db.query<{ key: string }>(`select key from "GuideMark" where "userId" = $1`, [found.id]);
    const saved = { userId: found.id, about: found.about, marks: marks.rows.map((m) => m.key) };
    await db.query(`delete from "GuideMark" where "userId" = $1`, [found.id]);
    await db.query(`update "ExecutorProfile" set about = '' where "userId" = $1`, [found.id]);
    return saved;
  });
}

/** id строки `User` по номеру в базе e2e. */
async function userIdOf(phone: string): Promise<string> {
  return withDb(async (db) => {
    const id = (await db.query<{ id: string }>(`select id from "User" where phone = $1`, [userPhone(phone)])).rows[0]?.id;
    if (!id) throw new Error(`В базе e2e нет человека с номером ${phone}`);
    return id;
  });
}

/** Отметки человека в базе e2e. */
async function marksOf(userId: string): Promise<string[]> {
  return withDb(async (db) => (await db.query<{ key: string }>(`select key from "GuideMark" where "userId" = $1`, [userId])).rows.map((m) => m.key));
}

/** Вернуть прежние отметки (с «Не показывать подсказки», как у засеянных людей) и прежнее «О себе». */
async function restoreSamat(saved: SavedMaster): Promise<void> {
  await withDb(async (db) => {
    await db.query(`delete from "GuideMark" where "userId" = $1`, [saved.userId]);
    for (const key of new Set([...saved.marks, "guides:off"])) {
      await db.query(`insert into "GuideMark" ("userId", key, "createdAt") values ($1, $2, now()) on conflict do nothing`, [saved.userId, key]);
    }
    await db.query(`update "ExecutorProfile" set about = $2 where "userId" = $1`, [saved.userId, saved.about]);
  });
}

test("мастер: знакомство, готовность профиля и рост после «О себе»", async ({ page }) => {
  test.setTimeout(240_000);
  const saved = await resetSamat();
  try {
    await loginV2(page, SAMAT, { role: "executor", guides: "on" });
    // Вход уже привёл на главную. Повторный `goto` оборвал бы фоновую отметку готовности, которую блок отправил при первом
    // показе: ключ остался бы в памяти вкладки, а до сервера не дошёл.
    if (new URL(page.url()).pathname !== "/") await open(page, "/");

    await walkIntro(page, master.intro);

    // Документы на проверке, счёт есть, цены называл; «О себе» пусто и работ 2 из 3 — 3 из 5 пунктов.
    const before = page.getByRole("heading", { level: 2, name: master.readiness.label(3, 5), exact: true });
    await expect(before).toBeVisible();
    const step = master.readiness.items.about;
    await page.getByRole("link", { name: `${master.readiness.nextStep} ${step.action} — ${step.gain}`, exact: true }).click();
    await expect(page).toHaveURL(/\/executor\/profile$/);

    await page.getByLabel(company.about.label).fill(saved.about.trim() === "" ? master.readiness.items.about.action : saved.about);
    await page.getByRole("button", { name: company.save, exact: true }).click();
    await expect(page.getByText(company.saved, { exact: true })).toBeVisible();

    // Следующее открытие главной: подсказки мастера (первая цель — готовность), затем 4 из 5 пунктов.
    await open(page, "/");
    await walkGuide(page);
    await expect(page.getByRole("heading", { level: 2, name: master.readiness.label(4, 5), exact: true })).toBeVisible();
    // Работ 2 из 3: следующий шаг называет, сколько осталось.
    const works = master.readiness.items.works;
    await expect(page.getByRole("link", { name: `${master.readiness.nextStep} ${works.more(1)} — ${works.gain}`, exact: true })).toBeVisible();
    // Отметки уходят на сервер в фоне: дождаться их, чтобы запоздавшая запись не легла после уборки.
    await expect.poll(() => marksOf(saved.userId)).toEqual(expect.arrayContaining(["intro:EXECUTOR", "progress:profile-partial", "guide:master-home"]));
  } finally {
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await restoreSamat(saved);
  }
});
