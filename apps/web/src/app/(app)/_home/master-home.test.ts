import { describe, expect, it } from "vitest";
import { masterGuides } from "@/i18n/ru/app/master-guides";
import { masterHome, masterReadiness, READINESS_HREFS, READINESS_TOTAL, shownDeals, MASTER_HREFS, type MasterDealInput, type MasterHomeInput, type ReadinessInput } from "./master-home";

const deal = (over: Partial<MasterDealInput> = {}): MasterDealInput => ({
  id: "d1",
  title: "Кухня",
  status: "IN_PROGRESS",
  hasOpenDispute: false,
  needsPosition: false,
  next: { action: "submitReady", mine: true },
  consentMissing: false,
  paid: false,
  manual: false,
  ...over,
});
const input = (over: Partial<MasterHomeInput> = {}): MasterHomeInput => ({ deals: [], counters: [], freshCount: 0, docs: null, ...over });
const counter = { requestId: "r1", requestTitle: "Заявка №1: Кухня", amountTiyn: 100n };
const okDocs = { kyc: "VERIFIED", payoutSet: true } as const;

describe("главная мастера: приоритет «Сейчас»", () => {
  it("сделка ждёт моего действия важнее всего: акт, оферта, согласие банку, начало работы", () => {
    const all = input({ counters: [counter], freshCount: 3, docs: { kyc: "NOT_SUBMITTED", payoutSet: false } });
    const pick = (d: MasterDealInput) => masterHome({ ...all, deals: [d] }).now.kind;
    expect(pick(deal({ next: { action: "signActEcp", mine: true } }))).toBe("sign-act");
    expect(pick(deal({ status: "CREATED", next: { action: "signContract", mine: true } }))).toBe("sign-offer");
    expect(pick(deal({ status: "CREATED", next: { action: "waitPayment", mine: false }, consentMissing: true }))).toBe("bank-consent");
    expect(pick(deal({ status: "PAID_HOLD", next: { action: "startWork", mine: true } }))).toBe("start");
  });

  it("срочнее из двух сделок идёт первой; главное действие ведёт в сделку", () => {
    const view = masterHome(
      input({ deals: [deal({ id: "a", next: { action: "startWork", mine: true } }), deal({ id: "b", next: { action: "signActEcp", mine: true } })] }),
    );
    expect(view.now.kind).toBe("sign-act");
    expect(view.primary).toEqual({ kind: "signAct", href: "/deals/b" });
  });

  it("завершённая сделка с «моим» шагом не считается", () => {
    expect(masterHome(input({ deals: [deal({ status: "SPLIT_PAYOUT", next: { action: "signActEcp", mine: true } })] })).now.kind).toBe("empty");
  });

  it("ответ покупателя в торге — выше новых заявок", () => {
    const view = masterHome(input({ counters: [counter], freshCount: 2 }));
    expect(view.now.kind).toBe("counter");
    expect(view.primary?.href).toBe("/executor/requests/r1");
  });

  it("новые заявки — выше документов; главное действие — список новых", () => {
    const view = masterHome(input({ freshCount: 2, docs: { kyc: "NOT_SUBMITTED", payoutSet: false } }));
    expect(view.now).toMatchObject({ kind: "fresh", freshCount: 2 });
    expect(view.primary?.href).toBe(MASTER_HREFS.fresh);
  });

  it("документы: отказ, не загружены, счёт не указан, на проверке (без кнопки)", () => {
    const k = (docs: MasterHomeInput["docs"]) => masterHome(input({ docs }));
    expect(k({ kyc: "REJECTED", payoutSet: true }).now.kind).toBe("kyc-rejected");
    expect(k({ kyc: "NOT_SUBMITTED", payoutSet: false }).primary?.href).toBe(MASTER_HREFS.kyc);
    expect(k({ kyc: "VERIFIED", payoutSet: false }).primary?.href).toBe(MASTER_HREFS.payout);
    const pending = k({ kyc: "PENDING", payoutSet: true });
    expect(pending.now.kind).toBe("kyc-pending");
    expect(pending.primary).toBeNull();
  });

  it("идёт работа — без главной кнопки, ссылка на сделку; ничего нет — пусто со ссылкой на компанию", () => {
    const working = masterHome(input({ deals: [deal()], docs: okDocs }));
    expect(working.now.kind).toBe("in-work");
    expect(working.primary).toBeNull();
    expect(working.secondary?.href).toBe("/deals/d1");
    const empty = masterHome(input({ docs: okDocs }));
    expect(empty.now.kind).toBe("empty");
    expect(empty.secondary?.href).toBe(MASTER_HREFS.company);
  });
});

describe("главная мастера: ожидание по сделке — словами её карточки", () => {
  const now = (d: Partial<MasterDealInput>) => masterHome(input({ deals: [deal(d)], docs: okDocs }));

  it.each([
    ["CREATED", "waitContractSignature", "waitOffer"],
    ["CREATED", "waitPayment", "waitPay"],
    ["CREATED", "waitPaymentConfirmation", "payPending"],
    ["READY", "waitAct", "waitAct"],
    ["ACCEPTED", "waitPayout", "waitPayout"],
    ["PAID_HOLD", "waitRefund", "settlement"],
    ["IN_PROGRESS", "waitDispute", "dispute"],
  ] as const)("%s, %s → %s: не «идёт работа», кнопки нет, ссылка — в сделку", (status, action, wait) => {
    const view = now({ status, next: { action, mine: false }, hasOpenDispute: action === "waitDispute" });
    expect(view.now).toMatchObject({ kind: "waiting", wait });
    expect(view.primary).toBeNull();
    expect(view.secondary?.href).toBe("/deals/d1");
  });

  it("ручной провайдер: покупатель только спросил, как перевести, — ждём оплату, а не «банк подтверждает»", () => {
    expect(now({ status: "CREATED", next: { action: "waitPaymentConfirmation", mine: false }, manual: true }).now).toMatchObject({ kind: "waiting", wait: "waitPay" });
  });

  it("оплата уже у мастера — «paid», пока банк проводит остальное; на другие шаги не влияет", () => {
    expect(now({ status: "ACCEPTED", next: { action: "waitPayout", mine: false }, paid: true }).now).toMatchObject({ kind: "waiting", wait: "paid" });
    expect(now({ status: "ACCEPTED", next: { action: "waitRefund", mine: false }, paid: true }).now).toMatchObject({ kind: "waiting", wait: "settlement" });
  });

  it("«что дальше» не прочиталось — «Откройте сделку», а не «ничего не требуется»", () => {
    expect(now({ next: null }).now).toMatchObject({ kind: "waiting", wait: "unknown" });
  });

  it("покупатель открыл спор, позиции мастера нет — это его шаг, раньше прочих", () => {
    const disputed = deal({ id: "s", hasOpenDispute: true, needsPosition: true, next: { action: "waitDispute", mine: false } });
    const view = masterHome(input({ deals: [deal({ id: "a", next: { action: "signActEcp", mine: true } }), disputed], counters: [counter], freshCount: 2 }));
    expect(view.now).toMatchObject({ kind: "position", deal: { id: "s" } });
    expect(view.primary).toEqual({ kind: "position", href: "/deals/s/dispute" });
  });

  it("из двух сделок — та, где мебель делает мастер", () => {
    const waiting = deal({ id: "w", status: "READY", next: { action: "waitAct", mine: false } });
    expect(masterHome(input({ deals: [waiting, deal({ id: "m" })], docs: okDocs })).now).toMatchObject({ kind: "in-work", deal: { id: "m" } });
  });
});

describe("shownDeals", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  it("до двух, сделка из «Сейчас» первая, остальное — «Все сделки»", () => {
    expect(shownDeals(list, "c")).toEqual({ shown: [{ id: "c" }, { id: "a" }], more: 2 });
    expect(shownDeals(list, null).shown.map((d) => d.id)).toEqual(["a", "b"]);
    expect(shownDeals(list.slice(0, 1), null).more).toBe(0);
  });
});

describe("masterReadiness", () => {
  const none = { docs: { kyc: "NOT_SUBMITTED", payoutSet: false }, about: "", publishedWorks: 0, offered: false } as const;
  const all = { docs: okDocs, about: "Делаю кухни 10 лет", publishedWorks: 3, offered: true } as const;
  const ready = (over: Partial<ReadinessInput> = {}, primaryHref: string | null = null) => masterReadiness({ ...none, ...over, primaryHref });

  it("0 из 5 — 0%, первый шаг — документы со ссылкой", () => {
    const r = ready();
    expect(r?.percent).toBe(0);
    expect(r?.items).toEqual({ documents: false, payout: false, about: false, works: false, price: false });
    expect(r?.next).toEqual({ item: "documents", href: MASTER_HREFS.kyc });
  });

  it("3 из 5 — 60%, следующий — первый невыполненный по порядку", () => {
    const r = ready({ docs: { kyc: "PENDING", payoutSet: true }, about: "О себе" });
    expect(r?.percent).toBe(60);
    expect(r?.next).toEqual({ item: "works", href: READINESS_HREFS.works });
  });

  it("5 из 5 — 100%, следующего шага нет", () => {
    const r = masterReadiness({ ...all, primaryHref: null });
    expect(r?.percent).toBe(100);
    expect(r?.next).toBeNull();
  });

  it("«О себе» из пробелов не засчитывается", () => {
    expect(ready({ about: "   \n\t " })?.items.about).toBe(false);
    expect(ready({ about: " да " })?.items.about).toBe(true);
  });

  it("опубликованных работ 2 — нет, 3 — да", () => {
    expect(ready({ publishedWorks: 2 })?.items.works).toBe(false);
    expect(ready({ publishedWorks: 3 })?.items.works).toBe(true);
  });

  it("документы: на проверке и проверены — да; не загружены и отказ — нет", () => {
    const docs = (kyc: "PENDING" | "VERIFIED" | "NOT_SUBMITTED" | "REJECTED") => ready({ docs: { kyc, payoutSet: true } })?.items.documents;
    expect(docs("PENDING")).toBe(true);
    expect(docs("VERIFIED")).toBe(true);
    expect(docs("NOT_SUBMITTED")).toBe(false);
    expect(docs("REJECTED")).toBe(false);
  });

  it("любое поле не прочиталось (null) — готовности нет", () => {
    expect(masterReadiness({ ...all, docs: null, primaryHref: null })).toBeNull();
    expect(masterReadiness({ ...all, about: null, primaryHref: null })).toBeNull();
    expect(masterReadiness({ ...all, publishedWorks: null, primaryHref: null })).toBeNull();
    expect(masterReadiness({ ...all, offered: null, primaryHref: null })).toBeNull();
  });

  it("следующий шаг совпадает с главным действием экрана — без ссылки (действие одно)", () => {
    const view = masterHome(input({ docs: { kyc: "NOT_SUBMITTED", payoutSet: false } }));
    expect(view.primary?.href).toBe(MASTER_HREFS.kyc);
    expect(ready({}, view.primary?.href ?? null)?.next).toEqual({ item: "documents", href: null });
    expect(ready({ docs: { kyc: "VERIFIED", payoutSet: false } }, MASTER_HREFS.kyc)?.next).toEqual({ item: "payout", href: MASTER_HREFS.payout });
  });

  it("процент — вниз до целого и совпадает с подписью «Профиль готов на N%» (один расчёт)", () => {
    const flags: ReadinessInput[] = [
      none,
      { ...none, offered: true },
      { ...none, offered: true, publishedWorks: 5 },
      { ...none, offered: true, publishedWorks: 5, about: "а" },
      { ...none, offered: true, publishedWorks: 5, about: "а", docs: { kyc: "REJECTED", payoutSet: true } },
      all,
    ];
    flags.forEach((flag, done) => {
      const r = masterReadiness({ ...flag, primaryHref: null });
      expect(r?.percent).toBe(Math.floor((done / READINESS_TOTAL) * 100));
      expect(Object.values(r?.items ?? {}).filter(Boolean)).toHaveLength(done);
      expect(masterGuides.readiness.label(done, READINESS_TOTAL)).toBe(`Профиль готов на ${r?.percent}%`);
    });
  });
});
