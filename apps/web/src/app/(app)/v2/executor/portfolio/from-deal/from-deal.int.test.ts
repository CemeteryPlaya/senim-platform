import { isRedirectError } from "next/dist/client/components/redirect-error";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { processDealMoney, setDealShowcase } from "@/modules/deal-core";
import { createPortfolioFromDeal } from "@/modules/companies";
import type { ActionResult } from "@/platform/action";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../../../../../test/factories";
import { makeDealWithReport } from "../../../../../../../test/factories/companies";
import { dealAt, signAct } from "../../../../../../../test/factories/deal";
import { freshBrowser, setEnv } from "../../../../../../../test/factories/identity";
import { signInAs } from "../../../../../../../test/factories/session";
import { fromDealSchema, PLACE_MIN } from "../_parts/work-schema";

const h = vi.hoisted(() => ({ device: "mobile" as "mobile" | "desktop", panel: vi.fn() }));
// Чтение блока карточки — настоящее, но со счётчиком вызовов: при выключенном флаге карточка его не вызывает.
vi.mock("@/modules/companies", async (original) => {
  const real = await original<typeof import("@/modules/companies")>();
  h.panel.mockImplementation(real.getDealPortfolioPanel);
  return { ...real, getDealPortfolioPanel: h.panel };
});
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("next/headers", async () => (await import("../../../../../../../test/factories/identity")).nextHeadersMock);
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }),
}));

const { default: FromDealPage } = await import("./[dealId]/page");
const { default: EditWorkPage } = await import("../[id]/page");
const { default: PortfolioPage } = await import("../page");
const { default: DealPage } = await import("../../../deals/[id]/(card)/page");
const { createWorkFromDealAction } = await import("../actions");
const { saveShowcaseAction } = await import("../../../deals/[id]/showcase/actions");

// «Работа из сделки в портфолио» (флаг dealPortfolio) на новых компонентах. Флаг выключен — шага на карточке сделки нет,
// экран — «Страница не найдена», действие отказывает; включён — шаг мастеру завершённой сделки, экран открывает черновик
// работы (`getDealPortfolioDraft`, как v1), чужая сделка — 404, повтор и двойное нажатие дают одну работу.

const f = ru.app.masterPortfolio.fromDeal;
const p = ru.app.masterDeal.card.portfolio;
const b = ru.app.deal.showcase.portfolio;
const flag = (on: boolean) => setEnv({ FEATURE_DEAL_PORTFOLIO: on ? "true" : "false" });

beforeEach(() => {
  freshBrowser({ "user-agent": "vitest" });
  setEnv({ SMS_PROVIDER: "mock", FEATURE_REVIEWS: "false" });
  h.device = "mobile";
  h.panel.mockClear();
  flag(true);
});

/** Страница → разметка, адрес перехода или `404`. */
async function outcome(page: () => Promise<ReactElement>): Promise<string> {
  try {
    return renderToStaticMarkup(await page());
  } catch (e) {
    if (isRedirectError(e)) return `redirect:${e.digest.split(";")[2]}`;
    const digest = typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : "";
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return "404";
    throw e;
  }
}

const fromDealPage = (dealId: string) => outcome(() => FromDealPage({ params: Promise.resolve({ dealId }) }));
const card = (id: string) => outcome(() => DealPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const primaries = (out: string) => [...out.matchAll(/<a [^>]*data-primary-action[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => ({ href: m[1], label: m[2] }));
const submitButtons = (out: string) => out.split("data-primary-action").length - 1;
const plain = (out: string) => out.replace(/<[^>]*>/g, "").replace(/&nbsp;| | /g, " ");
/** Слова, которых нет у мастера. */
const NOT_MASTER = /заказчик|комисси|эскроу|договор|отклик/i;

async function run<T>(promise: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  return promise;
}

async function signedIn<T extends { id: string }>(user: T): Promise<T> {
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  await signInAs(user);
  return user;
}

/** Завершённая сделка с фото сдачи (фабрика companies): мастер вошёл. */
async function doneDeal(opts: Parameters<typeof makeDealWithReport>[0] = {}) {
  const d = await makeDealWithReport(opts);
  await signedIn(d.executor);
  return d;
}

/** Сделка прошла весь путь (сдача с фото, акт, выплата) — для карточки сделки. */
async function paidOutDeal() {
  const executor = await makeExecutor();
  const f0 = await dealAt("READY", { executor });
  await signAct(f0.dealId);
  await processDealMoney(f0.dealId);
  await signedIn(executor);
  return f0;
}

const workInput = (d: Awaited<ReturnType<typeof makeDealWithReport>>, over: Record<string, unknown> = {}) => ({
  dealId: d.dealId,
  fileIds: d.finalPhotoIds,
  furnitureTypeId: d.furnitureTypeId,
  style: "scandi" as const,
  title: "Светлая кухня",
  description: "",
  place: "Астана",
  priceFrom: null,
  published: true,
  ...over,
});

describe("предел места v2 равен пределу модуля", () => {
  it("место работы из сделки: короче PLACE_MIN отклоняет и модуль, ровно PLACE_MIN пропускает схема v2", async () => {
    const d = await makeDealWithReport();
    await expect(createPortfolioFromDeal(d.executor, workInput(d, { place: "А".repeat(PLACE_MIN - 1) }))).rejects.toMatchObject({ code: "VALIDATION" });
    expect(fromDealSchema.safeParse(workInput(d, { place: "Ас".padEnd(PLACE_MIN, "т") })).success).toBe(true);
  });
});

describe("флаг dealPortfolio выключен: работы из сделки нет", () => {
  beforeEach(() => flag(false));

  it("карточка завершённой сделки мастера — без «Фото в портфолио» и без ссылки на экран; блок модуля не читается", async () => {
    const d = await paidOutDeal();
    const out = await card(d.dealId);
    expect(plain(out)).not.toContain(p.section);
    expect(out).not.toContain("/v2/executor/portfolio/from-deal/");
    expect(primaries(out)).toEqual([]);
    expect(h.panel).not.toHaveBeenCalled();
  });

  it("покупатель без выбора показа — входа «Фото в портфолио мастера» нет; выбор фото мастера не уведомляет", async () => {
    const d = await paidOutDeal();
    await signedIn(d.client);
    const out = await card(d.dealId);
    expect(plain(out)).not.toContain(b.section);
    expect(await run(saveShowcaseAction({ dealId: d.dealId, photos: true, price: false, address: "NONE", signature: "INITIAL" }))).toMatchObject({ ok: true });
    expect(await db.notification.count({ where: { userId: d.executor.id, kind: "portfolio.consent_given" } })).toBe(0);
  });

  it("экран — «Страница не найдена», и гостю; действие отказывает, работы не появляется; подсказки в портфолио нет", async () => {
    const d = await doneDeal();
    expect(await fromDealPage(d.dealId)).toBe("404");
    expect(await run(createWorkFromDealAction(workInput(d)))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await db.portfolioItem.count({ where: { dealId: d.dealId } })).toBe(0);
    expect(plain(await outcome(() => PortfolioPage()))).not.toContain(f.listHint);
    freshBrowser({ "user-agent": "vitest" });
    expect(await fromDealPage(d.dealId)).toBe("404");
  });
});

describe("флаг dealPortfolio включён: карточка сделки мастера", () => {
  it("завершённая сделка с фото сдачи: ссылка «Добавить в портфолио» на экран v2; главного действия нет (как в v1)", async () => {
    const d = await paidOutDeal();
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await card(d.dealId);
      expect(plain(out)).toContain(p.section);
      expect(plain(out)).toContain(p.waitingConsent);
      expect(primaries(out)).toEqual([]);
      expect(out).toContain(`href="/v2/executor/portfolio/from-deal/${d.dealId}"`);
      expect(plain(out)).toContain(p.add);
      expect(plain(out)).not.toMatch(NOT_MASTER);
    }
    expect(h.panel).toHaveBeenCalled();
  });

  it("работа уже добавлена — «Открыть работу» ссылкой, главного действия нет; покупатель разрешил — так и сказано", async () => {
    const d = await paidOutDeal();
    await setDealShowcase(d.client, { dealId: d.dealId, photos: true, price: false, address: "NONE", signature: "INITIAL" });
    const photo = await db.storedFile.findFirstOrThrow({ where: { dealId: d.dealId, purpose: "DELIVERY" } });
    const type = await db.furnitureType.create({ data: { slug: `t-${crypto.randomUUID().slice(0, 8)}`, name: "Кухня", active: true, sortOrder: 1 } });
    const created = await run(createWorkFromDealAction({ dealId: d.dealId, fileIds: [photo.id], furnitureTypeId: type.id, style: "loft", title: "Кухня", description: "", place: "Астана", priceFrom: null, published: true }));
    expect(created.ok).toBe(true);
    const item = await db.portfolioItem.findUniqueOrThrow({ where: { dealId: d.dealId } });
    const out = await card(d.dealId);
    expect(plain(out)).toContain(p.added);
    expect(out).toContain(`href="/v2/executor/portfolio/${item.id}"`);
    expect(primaries(out)).toEqual([]);
    expect(plain(out)).toContain(p.consentOk);
  });

  it("сделка не завершена — блока нет", async () => {
    const executor = await makeExecutor();
    const d = await dealAt("IN_PROGRESS", { executor });
    await signedIn(executor);
    const out = await card(d.dealId);
    expect(plain(out)).not.toContain(p.section);
    expect(out).not.toContain("/v2/executor/portfolio/from-deal/");
  });

  it("покупателю завершённой сделки блока мастера нет", async () => {
    const d = await paidOutDeal();
    await signedIn(d.client);
    const out = await card(d.dealId);
    expect(plain(out)).not.toContain(p.waitingConsent);
    expect(plain(out)).not.toContain(p.add);
    expect(out).not.toContain("/v2/executor/portfolio/from-deal/");
  });
});

describe("флаг dealPortfolio включён: разрешение покупателя", () => {
  it("отзывы выключены, выбора нет — «Выбрать, что показать» на экран выбора показа (главное действие); выбор отвечен — входа нет", async () => {
    const d = await paidOutDeal();
    await signedIn(d.client);
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await card(d.dealId);
      expect(plain(out)).toContain(b.section);
      expect(primaries(out)).toEqual([{ href: `/v2/deals/${d.dealId}/showcase`, label: b.action }]);
    }
    expect(await run(saveShowcaseAction({ dealId: d.dealId, photos: false, price: false, address: "NONE", signature: "INITIAL" }))).toMatchObject({ ok: true });
    const out = await card(d.dealId);
    expect(plain(out)).not.toContain(b.section);
    expect(primaries(out)).toEqual([]);
    expect(plain(out)).toContain(ru.app.deal.showcase.lineLabel);
  });

  it("отзывы включены: главное — «Оставить отзыв», вход на выбор показа — ссылкой", async () => {
    setEnv({ FEATURE_REVIEWS: "true" });
    const d = await paidOutDeal();
    await signedIn(d.client);
    const out = await card(d.dealId);
    expect(primaries(out)).toEqual([{ href: `/v2/deals/${d.dealId}/review`, label: ru.app.deal.card.now.review.action }]);
    expect(plain(out)).toContain(b.section);
    expect(out).toContain(`href="/v2/deals/${d.dealId}/showcase"`);
  });

  it("«фото: да» на экране выбора — мастер уведомлён (как ConsentForm v1), повтор — без второго; «нет» — уведомление об отзыве", async () => {
    const d = await paidOutDeal();
    await signedIn(d.client);
    const yes = { dealId: d.dealId, photos: true, price: false, address: "NONE", signature: "INITIAL" } as const;
    expect(await run(saveShowcaseAction(yes))).toMatchObject({ ok: true });
    expect(await run(saveShowcaseAction(yes))).toMatchObject({ ok: true });
    const given = await db.notification.findMany({ where: { userId: d.executor.id, kind: "portfolio.consent_given" } });
    expect(given).toHaveLength(1);
    expect(given[0]?.link).toBe(`/deals/${d.dealId}`);
    expect(await db.dealShowcase.findUniqueOrThrow({ where: { dealId: d.dealId } })).toMatchObject({ photos: true, price: false, address: "NONE" });
    expect(await run(saveShowcaseAction({ ...yes, photos: false }))).toMatchObject({ ok: true });
    expect(await db.notification.count({ where: { userId: d.executor.id, kind: "portfolio.consent_revoked" } })).toBe(1);
    expect((await db.dealShowcase.findUniqueOrThrow({ where: { dealId: d.dealId } })).photos).toBe(false);
  });
});

describe("флаг dealPortfolio включён: экран «Работа из сделки»", () => {
  it("черновик как в v1: фото сдачи отмечены, тип, стиль и город из заявки; одно главное действие; «Назад» — к сделке", async () => {
    const d = await doneDeal();
    const deal = await db.deal.findUniqueOrThrow({ where: { id: d.dealId } });
    for (const device of ["mobile", "desktop"] as const) {
      h.device = device;
      const out = await fromDealPage(d.dealId);
      expect(out).toContain(f.title);
      expect(plain(out)).toContain(f.lead(deal.number));
      expect(out).toContain(f.photoName(1));
      expect(out).toContain(f.photoName(2));
      for (const id of d.finalPhotoIds) expect(out).toMatch(new RegExp(`value="${id}"[^>]*checked|checked[^>]*value="${id}"`));
      expect(out).toMatch(new RegExp(`<option[^>]*value="${d.furnitureTypeId}"[^>]*selected`));
      expect(out).toMatch(/value="scandi"[^>]*checked|checked[^>]*value="scandi"/);
      expect(out).toContain('value="Астана"');
      // Точный адрес заявки в форму не попадает.
      expect(out).not.toContain("Тестовая");
      expect(plain(out)).toContain(f.waitingConsent);
      expect(out).toContain(`href="/v2/deals/${d.dealId}"`);
      expect(submitButtons(out)).toBe(1);
      expect((out.match(/<h1/g) ?? []).length).toBe(1);
      expect(plain(out)).not.toMatch(NOT_MASTER);
    }
  });

  it("чужая и несуществующая сделка — «Страница не найдена», без раскрытия", async () => {
    const d = await makeDealWithReport();
    await signedIn(await makeExecutor());
    expect(await fromDealPage(d.dealId)).toBe("404");
    expect(await fromDealPage("no-such-deal")).toBe("404");
    expect(await run(createWorkFromDealAction(workInput(d)))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await db.portfolioItem.count({ where: { dealId: d.dealId } })).toBe(0);
  });

  it("покупатель на экране — уходит в свой дом, не видит черновик", async () => {
    const d = await makeDealWithReport();
    await signedIn(await makeClient());
    expect(await fromDealPage(d.dealId)).toMatch(/^redirect:/);
  });

  it("сделка не завершена — объяснение без формы", async () => {
    const d = await doneDeal({ dealStatus: "IN_PROGRESS" });
    const out = await fromDealPage(d.dealId);
    expect(plain(out)).toContain(f.errors.notCompleted);
    expect(out).not.toContain(f.submit);
    expect(submitButtons(out)).toBe(0);
  });

  it("фото сдачи нет — объяснение без формы", async () => {
    const d = await doneDeal({ photos: 0 });
    const out = await fromDealPage(d.dealId);
    expect(plain(out)).toContain(f.noPhotos);
    expect(submitButtons(out)).toBe(0);
  });

  it("добавление: работа со ссылкой на сделку; повтор и двойное нажатие — та же работа; затем экран — «Открыть работу»", async () => {
    const d = await doneDeal();
    const [a, b] = await Promise.all([run(createWorkFromDealAction(workInput(d))), run(createWorkFromDealAction(workInput(d)))]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.data.id).toBe(b.data.id);
    const again = await run(createWorkFromDealAction(workInput(d, { title: "Другое название" })));
    expect(again).toMatchObject({ ok: true, data: { id: a.data.id, created: false } });
    expect(await db.portfolioItem.count({ where: { dealId: d.dealId } })).toBe(1);
    expect(await db.auditEvent.count({ where: { action: "portfolio.created_from_deal", entityId: a.data.id } })).toBe(1);

    const out = await fromDealPage(d.dealId);
    expect(plain(out)).toContain(f.already);
    expect(primaries(out)).toEqual([{ href: `/v2/executor/portfolio/${a.data.id}`, label: f.open }]);
    expect(plain(out)).toContain(f.mark);
    expect(plain(out)).toContain(f.waitingChip);

    // Экран работы: пометка «Выполнено на …», разрешение покупателя и ссылка на сделку — как в v1.
    const edit = await outcome(() => EditWorkPage({ params: Promise.resolve({ id: a.data.id }) }));
    expect(plain(edit)).toContain(f.mark);
    expect(edit).toContain(`href="/v2/deals/${d.dealId}"`);
    expect(plain(edit)).not.toMatch(NOT_MASTER);
  });

  it("ошибки у полей словами мастера: без фото, чужие фото, адрес вместо города", async () => {
    const d = await doneDeal();
    const other = await makeDealWithReport({ executor: d.executor });
    expect(await run(createWorkFromDealAction(workInput(d, { fileIds: [] })))).toMatchObject({ ok: false, fieldErrors: { fileIds: [f.errors.photos] } });
    expect(await run(createWorkFromDealAction(workInput(d, { fileIds: other.finalPhotoIds })))).toMatchObject({ ok: false, fieldErrors: { fileIds: [f.errors.photosNotFromDeal] } });
    expect(await run(createWorkFromDealAction(workInput(d, { place: "ул. Абая 10, кв. 5" })))).toMatchObject({ ok: false, fieldErrors: { place: [ru.app.masterPortfolio.form.errors.place] } });
    expect(await run(createWorkFromDealAction(workInput(d, { place: "А" })))).toMatchObject({ ok: false, fieldErrors: { place: [f.errors.placeLength(PLACE_MIN, 80)] } });
    expect(await db.portfolioItem.count({ where: { dealId: d.dealId } })).toBe(0);
  });

  it("портфолио: подсказка, где добавить работу из сделки", async () => {
    const d = await doneDeal();
    await run(createWorkFromDealAction(workInput(d)));
    expect(plain(await outcome(() => PortfolioPage()))).toContain(f.listHint);
  });
});
