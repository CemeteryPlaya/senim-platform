import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { computeDealMoney, kztToTiyn } from "@/modules/payments/client";
import { CLIENTS } from "@/seed/data";
import { buyerOffers, offerPath, SEED_BUYER, seedBuyerState, seedOffer, type BuyerOffer } from "../offers";
import { freshIin, freshPhone, loginV2, open, passOnboarding, publishTender } from "../support";

/**
 * Торг до сделки (набор flows: база e2e пересеяна перед прогоном, данные меняются). Засеянный покупатель (Айгерим, тендер
 * на кухню) на предложении с ценой мастера предлагает свою цену (ошибка у поля, затем «ждём ответа»), отзывает её, а на
 * предложении со встречной ценой мастера принимает её двойным нажатием: одна сделка, переход на /deals/<id>.
 * Итог на компьютере — в том же сценарии, вторым контекстом с окном компьютера: предложение ведёт в сделку, денег на нём
 * нет, два других предложения заявки закрыты.
 *
 * Сторона мастера — в v2 (`/executor/requests/<id>`), до того как покупатель примет цену: Руслан Ким (мастер того же
 * уровня без предложения по кухне) отправляет предложение формой с живым расчётом «Вы получите» (двойное нажатие — одно
 * предложение) и отзывает его целиком; Ерлан Жумабаев (его цену покупатель перебил своей) видит цену покупателя и
 * «Вы получите» в подтверждении «Принять», не принимает, а называет свою цену и отзывает её. После сделки по другому
 * предложению Ерлан на компьютере видит «Покупатель выбрал другого мастера». Мастер цену в этом сценарии не принимает:
 * сделка по тендеру сида одна (принять дважды — одна сделка — проверяют интеграционные тесты действий мастера).
 *
 * Сделка по тендеру сида одна на пересев, поэтому сценарий идёт только в проекте flows-mobile; в flows-desktop он явно
 * пропущен (вид компьютера проверяет второй контекст). Вход — через identity один раз на человека (состояние во временной
 * папке ОС).
 *
 * ФИО и ИИН — при заключении оферты (спека 2026-12-13, п. 7): второй сценарий — новый покупатель без них (после входа
 * только имя) публикует свой заказ, Ерлан присылает цену; «Предложить свою цену» показывает поля ФИО и ИИН в форме, «Принять
 * цену» — окно с ними; ИИН чужого профиля — ошибка у поля, верный — сделка. Покупатель каждый раз новый, поэтому этот
 * сценарий идёт в обоих проектах flows (шторка на телефоне, окно на компьютере).
 */

const t = ru.app.offer;
const mt = ru.app.masterOffer;
const person = ru.identity.clientIdentity;

/** Засеянные мастера (src/seed/data.ts): Ерлан — с предложением по кухне, Руслан Ким — того же уровня, без предложения. */
const MASTERS = { erlan: "+77000000201", kim: "+77000000203" } as const;

/** Вход мастером через identity один раз за прогон: состояние — во временной папке ОС. */
async function masterState(browser: Browser, baseURL: string | undefined, phone: string, file: string): Promise<string> {
  const target = path.join(tmpdir(), "senim-e2e-v2", file);
  mkdirSync(path.dirname(target), { recursive: true });
  const context = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Almaty" });
  try {
    const page = await context.newPage();
    await loginV2(page, phone);
    await passOnboarding(page);
    await context.storageState({ path: target });
  } finally {
    await context.close();
  }
  return target;
}

const masterPath = (requestId: string) => `/executor/requests/${requestId}`;

/** Экран заявки мастера: один h1, не больше одного главного действия; покупатель не назван, его 2% и «к оплате» не видны. */
async function openMaster(page: Page, requestId: string): Promise<void> {
  await open(page, masterPath(requestId));
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
  await expect(page.getByRole("main")).not.toContainText(/Айгерим|Сапарова|\+7\s?700|2\s?%|защит[аыеу] сделки|к оплате|комисси|эскроу|заказчик|отклик/i);
}

const heading2 = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

async function openOffer(page: Page, offer: BuyerOffer): Promise<void> {
  await open(page, offerPath(offer));
  await expect(page.getByRole("heading", { level: 1, name: t.title })).toBeVisible();
  await expect(page.getByRole("main").getByText(`Исполнитель №${offer.publicNumber}`, { exact: true })).toBeVisible();
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.locator("[data-primary-action]").count()).toBeLessThanOrEqual(1);
}

test("мастер в v2 отправляет и отзывает предложение, торгуется; покупатель предлагает свою цену, отзывает её и принимает встречную цену мастера — одна сделка", async ({ browser }, info) => {
  test.skip(info.project.name !== "flows-mobile", "сделка по тендеру сида одна на пересев: сценарий — в flows-mobile, вид компьютера — вторым контекстом в нём же");
  test.setTimeout(360_000);
  const priced = await seedOffer("masterPrice");
  const countered = await seedOffer("masterCounter");
  const erlanOffer = await seedOffer("waiting", (o) => o.requestId === countered.requestId);
  const baseURL = info.project.use.baseURL;
  const phoneOf = (state: string): Promise<BrowserContext> =>
    browser.newContext({ ...devices["Pixel 7"], baseURL, locale: "ru-RU", timezoneId: "Asia/Almaty", storageState: state });
  const kitchen = countered.requestId;
  const offersOnKitchen = async () => (await buyerOffers(SEED_BUYER.phone)).filter((o) => o.requestId === kitchen);

  // ── Мастер Ким: форма предложения с живым расчётом, ошибка у поля, двойное нажатие — одно предложение; отзыв целиком.
  const kimState = await masterState(browser, baseURL, MASTERS.kim, "negotiation-flow-kim.json");
  const kim = await phoneOf(kimState);
  const kimPage = await kim.newPage();
  await openMaster(kimPage, kitchen);
  await expect(heading2(kimPage, mt.now.form.title)).toBeVisible();
  // ADR-016: до выбора адреса нет — ни строки, ни пояснения; город — да.
  await expect(kimPage.getByRole("main")).not.toContainText(mt.request.address);
  const before = (await offersOnKitchen()).length;
  await kimPage.getByLabel(mt.form.price).fill("0");
  await kimPage.getByLabel(mt.form.days).fill("30");
  await kimPage.locator("[data-primary-action]").click();
  await expect(kimPage.getByText(mt.errors.price)).toBeVisible();
  await kimPage.getByLabel(mt.form.price).fill("1 010 000");
  const kimMoney = computeDealMoney(kztToTiyn(1_010_000));
  await expect(kimPage.getByRole("main")).toContainText(formatMoney(kimMoney.payoutTiyn));
  await expect(kimPage.getByRole("main")).toContainText(formatMoney(kimMoney.guaranteeTiyn));
  // ADR-015: покупатель платит ровно цену мастера («Цена покупателю X» — та же цена), доплат нет — ни комиссии, ни
  // строки «Защита сделки».
  await expect(kimPage.getByRole("main")).not.toContainText(/комисси/i);
  await expect(kimPage.getByRole("main")).not.toContainText(/защита сделки/i);
  await kimPage.locator("[data-primary-action]").dblclick();
  await expect(heading2(kimPage, mt.now.waiting.title)).toBeVisible({ timeout: 30_000 });
  await expect(kimPage.locator("[data-primary-action]")).toHaveCount(0);
  expect((await offersOnKitchen()).length).toBe(before + 1);
  await kimPage.getByRole("button", { name: mt.actions.menu }).click();
  // Меню kit на телефоне — шторка с кнопками, на компьютере — список пунктов.
  await kimPage
    .getByRole("menuitem", { name: mt.actions.withdrawOffer })
    .or(kimPage.getByRole("dialog").getByRole("button", { name: mt.actions.withdrawOffer }))
    .click();
  await kimPage.getByRole("dialog", { name: mt.withdrawOfferConfirm.title }).getByRole("button", { name: mt.withdrawOfferConfirm.confirm }).click();
  await expect(heading2(kimPage, mt.now.withdrawn.title)).toBeVisible();
  expect((await offersOnKitchen()).filter((o) => o.offerStatus === "WITHDRAWN")).toHaveLength(1);
  await kim.close();

  // ── Мастер Ерлан: цена покупателя → «Принять X» показывает «Вы получите» (не принимает) → своя цена → отзыв цены.
  const erlanState = await masterState(browser, baseURL, MASTERS.erlan, "negotiation-flow-erlan.json");
  const erlan = await phoneOf(erlanState);
  const erlanPage = await erlan.newPage();
  const buyerPrice = erlanOffer.rounds.find((r) => r.status === "PROPOSED")?.amountTiyn;
  if (buyerPrice === undefined) throw new Error("нет открытой цены покупателя");
  const forErlan = computeDealMoney(buyerPrice);
  await openMaster(erlanPage, kitchen);
  await expect(heading2(erlanPage, mt.now.buyerPrice.title(formatMoney(buyerPrice)))).toBeVisible();
  await expect(erlanPage.locator("[data-primary-action]")).toHaveText(mt.actions.accept(formatMoney(buyerPrice)));
  await expect(erlanPage.getByRole("main")).toContainText(formatMoney(forErlan.payoutTiyn));
  await erlanPage.locator("[data-primary-action]").click();
  const acceptDialog = erlanPage.getByRole("dialog", { name: mt.acceptConfirm.title(formatMoney(buyerPrice)) });
  await expect(acceptDialog).toContainText(formatMoney(forErlan.payoutTiyn));
  await acceptDialog.getByRole("button", { name: ru.app.kit.cancel }).click();
  await expect(acceptDialog).toBeHidden();
  await erlanPage.getByRole("button", { name: mt.actions.propose }).click();
  const sheet = erlanPage.getByRole("dialog", { name: mt.propose.title });
  await sheet.getByLabel(mt.propose.amount).fill("1 000 000");
  await expect(sheet).toContainText(formatMoney(computeDealMoney(kztToTiyn(1_000_000)).payoutTiyn));
  await sheet.getByRole("button", { name: mt.propose.submit }).dblclick();
  await expect(sheet).toBeHidden();
  await expect(heading2(erlanPage, mt.now.waiting.title)).toBeVisible();
  const erlanRounds = (await offersOnKitchen()).find((o) => o.offerId === erlanOffer.offerId)?.rounds ?? [];
  expect(erlanRounds.filter((r) => r.party === "EXECUTOR" && r.status === "PROPOSED").map((r) => r.amountTiyn)).toEqual([kztToTiyn(1_000_000)]);
  await erlanPage.getByRole("button", { name: mt.actions.withdrawPrice }).click();
  await erlanPage.getByRole("dialog", { name: mt.withdrawPriceConfirm.title }).getByRole("button", { name: mt.withdrawPriceConfirm.confirm }).click();
  await expect(heading2(erlanPage, mt.now.youWithdrew.title)).toBeVisible();
  await expect(erlanPage.locator("[data-primary-action]")).toHaveText(mt.actions.propose);
  await erlan.close();

  // ── Покупатель.
  const storageState = await seedBuyerState(browser, baseURL, "negotiation-flow.json");
  const phone = await phoneOf(storageState);
  const page = await phone.newPage();

  // Своя цена на цену мастера: ошибка у поля, затем отправка — «Ждём ответа мастера», главного действия нет.
  await openOffer(page, priced);
  await page.getByRole("button", { name: t.actions.propose }).click();
  const form = page.getByRole("dialog", { name: t.propose.title });
  await form.getByLabel(t.propose.amount).fill("0");
  await form.getByRole("button", { name: t.propose.submit }).click();
  await expect(form.getByText(t.errors.amount)).toBeVisible();
  // Выше открытой цены мастера — отказ у поля с его ценой, окно открыто, предложения нет (db-6).
  const asked = priced.rounds.find((r) => r.status === "PROPOSED")?.amountTiyn;
  if (asked === undefined) throw new Error("нет открытой цены мастера");
  await expect(form).toContainText(t.propose.masterPrice(formatMoney(asked)));
  await form.getByLabel(t.propose.amount).fill(String(asked / 100n + 1n));
  await form.getByRole("button", { name: t.propose.submit }).click();
  await expect(form.getByText(ru.requests.errors.aboveMasterPrice(formatMoney(asked)))).toBeVisible();
  expect((await buyerOffers(SEED_BUYER.phone)).find((o) => o.offerId === priced.offerId)?.rounds.filter((r) => r.party === "CLIENT")).toHaveLength(0);
  await form.getByLabel(t.propose.amount).fill("1 100 000");
  await form.getByRole("button", { name: t.propose.submit }).dblclick();
  await expect(form).toBeHidden();
  await expect(heading2(page, t.now.waiting.title)).toBeVisible();
  await expect(page.locator("[data-primary-action]")).toHaveCount(0);
  await expect(page.getByText(t.money.titleWaiting, { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: t.history.title })).toContainText(t.history.you);
  expect((await buyerOffers(SEED_BUYER.phone)).find((o) => o.offerId === priced.offerId)?.rounds.filter((r) => r.party === "CLIENT")).toHaveLength(1);

  // Отозвать: подтверждение, после — своей цены, ждущей ответа, нет; главное — «Предложить свою цену».
  await page.getByRole("button", { name: t.actions.withdraw }).click();
  await page.getByRole("dialog", { name: t.withdrawConfirm.title }).getByRole("button", { name: t.withdrawConfirm.confirm }).click();
  await expect(heading2(page, t.now.youWithdrew.title)).toBeVisible();
  await expect(page.locator("[data-primary-action]")).toHaveText(t.actions.propose);
  await expect(page.getByRole("list", { name: t.history.title })).toContainText(t.history.status.WITHDRAWN);

  // Открытой цены нет: в поле — последняя цена мастера; выше неё и ниже половины — предупреждение, не отказ (db-5, db-6).
  await page.locator("[data-primary-action]").click();
  await expect(form.getByLabel(t.propose.amount)).toHaveValue(new RegExp(`^${String(asked / 100n).replace(/\B(?=(\d{3})+$)/g, "\\s")}$`));
  await form.getByLabel(t.propose.amount).fill("5");
  await expect(form.getByText(t.propose.warnings.low(formatMoney(asked)))).toBeVisible();
  await form.getByLabel(t.propose.amount).fill(String(asked / 100n + 1n));
  await expect(form.getByText(t.propose.warnings.above(formatMoney(asked)))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  // Встречная цена мастера: «Принять X» → подтверждение с суммой к оплате → двойное нажатие → сделка.
  const price = countered.rounds.find((r) => r.status === "PROPOSED")?.amountTiyn;
  if (price === undefined) throw new Error("нет открытой цены мастера");
  const m = computeDealMoney(price);
  await openOffer(page, countered);
  await page.locator("[data-primary-action]").click();
  const confirm = page.getByRole("dialog", { name: t.acceptConfirm.title(formatMoney(m.priceTiyn)) });
  await expect(confirm).toContainText(formatMoney(m.buyerTotalTiyn));
  await confirm.getByRole("button", { name: t.acceptConfirm.confirm }).dblclick();
  await page.waitForURL(/\/deals\/[^/?#]+$/, { timeout: 30_000 });
  const dealId = new URL(page.url()).pathname.split("/").at(-1);

  // Одна сделка: у заявки в базе ровно она, по встречной цене мастера.
  const after = (await buyerOffers(SEED_BUYER.phone)).filter((o) => o.requestId === countered.requestId);
  expect(after.filter((o) => o.dealId !== null).map((o) => [o.offerId, o.dealId])).toEqual([[countered.offerId, dealId]]);
  await phone.close();

  // Итог на компьютере: предложение ведёт в сделку (цена строкой, без блока денег), остальные закрыты.
  const desktop = await browser.newContext({ ...devices["Desktop Chrome"], baseURL, locale: "ru-RU", timezoneId: "Asia/Almaty", storageState });
  const screen = await desktop.newPage();
  await openOffer(screen, countered);
  await expect(heading2(screen, t.now.deal.title)).toBeVisible();
  await expect(screen.getByRole("main")).toContainText(t.now.deal.body(formatMoney(m.priceTiyn)));
  await expect(screen.getByRole("main")).not.toContainText(t.money.total);
  await expect(screen.locator("[data-primary-action]")).toHaveAttribute("href", `/deals/${dealId}`);
  const declined = after.filter((o) => o.offerStatus === "DECLINED");
  expect(declined).toHaveLength(2);
  for (const offer of declined) {
    await openOffer(screen, offer);
    await expect(heading2(screen, t.now.otherChosen.title)).toBeVisible();
    await expect(screen.locator("[data-primary-action]")).toHaveCount(0);
  }
  await desktop.close();

  // Мастер Ерлан на компьютере: покупатель выбрал другого мастера — торг закрыт, главного действия и меню отзыва нет.
  const erlanDesktop = await browser.newContext({ ...devices["Desktop Chrome"], baseURL, locale: "ru-RU", timezoneId: "Asia/Almaty", storageState: erlanState });
  const closed = await erlanDesktop.newPage();
  await openMaster(closed, kitchen);
  await expect(heading2(closed, mt.now.otherChosen.title)).toBeVisible();
  await expect(closed.locator("[data-primary-action]")).toHaveCount(0);
  await expect(closed.getByRole("button", { name: mt.actions.menu })).toHaveCount(0);
  await erlanDesktop.close();
});

test("новый покупатель без ФИО и ИИН: своя цена — поля в форме; «Принять цену» — окно с ФИО и ИИН, ИИН чужого профиля у поля, затем одна сделка", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(300_000);
  const baseURL = info.project.use.baseURL;
  const device = info.project.name === "flows-desktop" ? devices["Desktop Chrome"] : devices["Pixel 7"];

  // ── Покупатель: вход (согласие и имя), свой заказ.
  const phone = freshPhone();
  await loginV2(page, phone.typed);
  await passOnboarding(page, { name: "Айжан" });
  const requestId = await publishTender(page);

  // ── Мастер Ерлан присылает цену.
  const erlanState = await masterState(browser, baseURL, MASTERS.erlan, `identity-flow-${info.project.name}-erlan.json`);
  const erlan = await browser.newContext({ ...device, baseURL, locale: "ru-RU", timezoneId: "Asia/Almaty", storageState: erlanState });
  const erlanPage = await erlan.newPage();
  await openMaster(erlanPage, requestId);
  await erlanPage.getByLabel(mt.form.price).fill("900 000");
  await erlanPage.getByLabel(mt.form.days).fill("30");
  await erlanPage.locator("[data-primary-action]").click();
  await expect(heading2(erlanPage, mt.now.waiting.title)).toBeVisible({ timeout: 30_000 });
  await erlan.close();

  const offersOf = async () => (await buyerOffers(`+7${phone.digits}`)).filter((o) => o.requestId === requestId);
  const [offer] = await offersOf();
  if (!offer) throw new Error("Нет предложения Ерлана по заказу нового покупателя");
  const m = computeDealMoney(kztToTiyn(900_000));
  await openOffer(page, offer);

  // «Предложить свою цену»: под суммой — строка «ФИО и ИИН нужны для оферты…» и поля ФИО и ИИН; без них — ошибки у полей, цены нет.
  await page.getByRole("button", { name: t.actions.propose }).click();
  const form = page.getByRole("dialog", { name: t.propose.title });
  await expect(form.getByText(t.identity.lead)).toBeVisible();
  await expect(form.getByLabel(person.fullName)).toBeVisible();
  await expect(form.getByLabel(person.iin, { exact: true })).toBeVisible();
  await form.getByLabel(t.propose.amount).fill("850 000");
  await form.getByRole("button", { name: t.propose.submit }).click();
  await expect(form.getByText(person.fullNameRequired, { exact: true })).toBeVisible();
  await expect(form.getByText(person.iinRequired, { exact: true })).toBeVisible();
  expect((await offersOf())[0]?.rounds.filter((r) => r.party === "CLIENT")).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  // «Принять цену»: окно с ценой и суммой к оплате, строкой и полями; фокус — на ФИО. Слова «договор» покупатель не видит.
  await page.locator("[data-primary-action]").click();
  const accept = page.getByRole("dialog", { name: t.acceptConfirm.title(formatMoney(m.priceTiyn)) });
  await expect(accept).toContainText(t.acceptConfirm.description({ price: formatMoney(m.buyerTotalTiyn) }));
  await expect(accept.getByText(t.identity.lead)).toBeVisible();
  await expect(accept).not.toContainText(/договор(?!ит)/i);
  const fullName = accept.getByLabel(person.fullName);
  const iin = accept.getByLabel(person.iin, { exact: true });
  await expect(fullName).toBeFocused();
  const submit = accept.getByRole("button", { name: t.acceptConfirm.confirm, exact: true });

  // Пусто — ошибки у обоих полей, без общей плашки.
  await submit.click();
  await expect(accept.getByText(person.fullNameRequired, { exact: true })).toBeVisible();
  await expect(accept.getByText(person.iinRequired, { exact: true })).toBeVisible();

  // ИИН чужого профиля (засеянная Айгерим) — ошибка у поля ИИН со ссылкой в поддержку; ФИО остаётся; сделки нет.
  await fullName.fill("Сапарова Айжан");
  await iin.fill(CLIENTS.aigerim.iin);
  await submit.click();
  await expect(accept.getByText(person.iinTaken)).toBeVisible();
  await expect(accept.getByRole("link", { name: person.supportLink })).toHaveAttribute("href", /^mailto:.+@.+/);
  await expect(iin).toHaveAttribute("aria-invalid", "true");
  await expect(fullName).toHaveValue("Сапарова Айжан");
  expect((await offersOf())[0]?.dealId).toBeNull();

  // Верный ИИН, двойное нажатие — одна сделка, переход на неё; полного ИИН нет ни в адресе, ни на странице.
  const own = freshIin();
  await iin.fill(own);
  await submit.dblclick();
  await page.waitForURL(/\/deals\/[^/?#]+$/, { timeout: 30_000 });
  const dealId = new URL(page.url()).pathname.split("/").at(-1);
  expect((await offersOf()).filter((o) => o.dealId !== null).map((o) => o.dealId)).toEqual([dealId]);
  expect(page.url()).not.toContain(own);

  // ФИО и ИИН записаны: в «Моих данных» — ФИО и последние 4 цифры ИИН.
  await open(page, "/profile/data");
  await expect(page.getByRole("main").getByText("Сапарова Айжан")).toBeVisible();
  await expect(page.getByText(ru.app.profile.data.iinMasked(own.slice(-4)))).toBeVisible();
  expect(await page.content()).not.toContain(own);
});
