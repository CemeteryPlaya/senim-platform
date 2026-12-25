import { describe, expect, it } from "vitest";
import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import type { AuditView } from "@/modules/operator";
import type { MoneyBlock, MoneyHistoryItem } from "@/modules/payments";
import { disputeMoney, disputeTone, historyTimeline, moneyTimeline, openedLine, workView } from "./dispute-view";
import { hoursOptions } from "../requests/hours";
import { previewState } from "./[id]/preview";

const m = ru.app.operatorDisputes.money;
const bank = { bankBalanceTiyn: 12_000_00n, isTest: false };
const at = new Date("2026-11-10T10:00:00+05:00");

describe("disputeMoney: блок денег по журналу", () => {
  const cases: [string, MoneyBlock, { tone: string; title: string; amount: bigint }][] = [
    ["оплаты нет", { kind: "awaiting", payment: "none", ...bank }, { tone: "awaiting", title: m.awaiting, amount: 0n }],
    ["деньги под защитой", { kind: "protected", amountTiyn: 1_000_00n, reservedAt: at, operationRef: null, ...bank }, { tone: "protected", title: m.protected, amount: 1_000_00n }],
    ["выплата заморожена", { kind: "frozen", amountTiyn: 2_000_00n, frozenAt: at, ...bank }, { tone: "frozen", title: m.frozen, amount: 2_000_00n }],
    [
      "выплачено мастеру",
      { kind: "completed", paidToMasterTiyn: 3_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, settled: true, completedAt: at, ...bank },
      { tone: "completed", title: m.completed, amount: 3_000_00n },
    ],
    [
      "выплата ждёт банка",
      { kind: "completed", paidToMasterTiyn: 3_000_00n, protectionTiyn: 0n, refundedTiyn: 0n, settled: false, completedAt: null, ...bank },
      { tone: "completed", title: m.completedPending, amount: 3_000_00n },
    ],
    ["возврат ждёт банка", { kind: "refunded", amountTiyn: 4_000_00n, settled: false, refundedAt: null, ...bank }, { tone: "refunded", title: m.refundedPending, amount: 4_000_00n }],
  ];

  it.each(cases)("%s", (_name, block, expected) => {
    expect(disputeMoney(block)).toMatchObject({ ...expected, rows: [{ label: m.bankBalance, amount: 12_000_00n }] });
  });

  it("выплату мастеру банк отклонил — «отклонена», а не «ждёт подтверждения»; деньги дошли — отказ прежней попытки не важен", () => {
    const paid = (settled: boolean): MoneyBlock => ({ kind: "completed", paidToMasterTiyn: 1n, protectionTiyn: 0n, refundedTiyn: 0n, settled, completedAt: null, ...bank });
    expect(disputeMoney(paid(false), true).title).toBe(m.completedRejected);
    expect(disputeMoney(paid(true), true).title).toBe(m.completed);
  });

  it("тестовые деньги — без примечания в панели: тестовую сделку называет провайдер в «Сторонах»", () => {
    expect(disputeMoney({ kind: "frozen", amountTiyn: 1n, frozenAt: at, bankBalanceTiyn: 1n, isTest: true })).not.toHaveProperty("note");
  });
});

describe("workView: сдача и ход работ", () => {
  const w = ru.app.operatorDisputes.card.work;
  const photo = (id: string) => ({ id, src: `/f/${id}.jpg` });
  const ready = { at, photos: [photo("r1"), photo("r2")], marked: true, distanceM: 40, withinRadius: true, radiusM: 300 };

  it("сдано у адреса, далеко, без расстояния; фото с подписями", () => {
    expect(workView(ready, []).ready).toEqual({
      line: w.ready(formatDateTime(at)),
      place: w.near(40),
      far: false,
      photos: [
        { ...photo("r1"), alt: w.readyPhoto(1) },
        { ...photo("r2"), alt: w.readyPhoto(2) },
      ],
    });
    expect(workView({ ...ready, distanceM: 2500, withinRadius: false }, []).ready).toMatchObject({ place: w.far(2500, 300), far: true });
    // Расстояния нет по двум причинам: мастер не отметил место или у адреса нет точки. Для решения спора это разное.
    const blind = { ...ready, distanceM: null, withinRadius: null };
    expect(workView({ ...blind, marked: false }, []).ready).toMatchObject({ place: "Мастер не отметил место сдачи", far: false });
    expect(workView(blind, []).ready).toMatchObject({ place: "Место отмечено, у адреса заказа нет точки на карте", far: false });
    expect(workView(null, []).ready).toBeNull();
  });

  it("отчёты — новые сверху, без названия — «Отчёт»", () => {
    const report = (id: string, title: string | null, day: string) => ({ id, title, text: `текст ${id}`, createdAt: new Date(day), photos: [photo(id)] });
    const { reports } = workView(null, [report("a", "Корпус", "2026-11-01T10:00:00+05:00"), report("b", null, "2026-11-05T10:00:00+05:00")]);
    expect(reports.map((r) => r.id)).toEqual(["b", "a"]);
    expect(reports[0]).toMatchObject({ title: w.report(w.untitled, formatDateTime(new Date("2026-11-05T10:00:00+05:00"))), text: "текст b", photos: [{ alt: w.reportPhoto(w.untitled, 1) }] });
  });
});

describe("ленты", () => {
  it("журнал денег: тип и статус, сумма в тиынах; пометки «тестовая» у операции нет (её называет провайдер сделки)", () => {
    const item = (over: Partial<MoneyHistoryItem>): MoneyHistoryItem => ({
      id: "1",
      type: "HOLD",
      status: "SUCCEEDED",
      amountTiyn: 500_00n,
      at,
      basisDocumentId: null,
      operationRef: null,
      isTest: false,
      ...over,
    });
    const [plain, test] = moneyTimeline([item({}), item({ id: "2", type: "FREEZE", status: "PENDING", isTest: true })]);
    expect(plain).toMatchObject({ title: `${m.types.HOLD}, ${m.status.SUCCEEDED}`, amount: 500_00n });
    expect(plain?.text).toBeUndefined();
    expect(test).toMatchObject({ title: `${m.types.FREEZE}, ${m.status.PENDING}` });
    expect(test?.text).toBeUndefined();
  });

  it("история сделки: название события из текстов сделки, неизвестный код — как есть; время и автор одной строкой, без сущности", () => {
    const event = (action: string, actorRole: string, entityType = "Dispute"): AuditView => ({
      seq: "1",
      createdAt: at,
      actorId: null,
      actorRole,
      action,
      entityType,
      entityId: "d1",
      scope: "deal:x",
      before: null,
      after: null,
      meta: null,
      ip: null,
      userAgent: null,
    });
    // Новые сверху: журнал отдаёт события по возрастанию.
    const [unknown, known] = historyTimeline([event("dispute.opened", "CLIENT"), event("some.new_code", "ROBOT", "SomethingNew")]);
    expect(known).toMatchObject({ title: ru.deal.history.action["dispute.opened"], time: `${formatDateTime(at)} · ${ru.deal.history.actor.CLIENT}` });
    expect(known).not.toHaveProperty("text");
    expect(unknown).toMatchObject({ title: "some.new_code", time: `${formatDateTime(at)} · ROBOT` });
    const [masked, signing] = historyTimeline([event("document.signing.started", "EXECUTOR"), event("chat.contacts_masked", "SYSTEM")]);
    expect(signing?.title).toBe("Сторона начала подпись документа");
    expect(masked?.title).toBe(ru.app.operatorDeals.audit.actions["chat.contacts_masked"]);
  });
});

describe("история спора: одинаковые события подряд", () => {
  const event = (seq: number, action: string, actorRole: string): AuditView => ({
    seq: String(seq),
    createdAt: new Date(at.getTime() + seq * 60_000),
    actorId: null,
    actorRole,
    action,
    entityType: "deal",
    entityId: "d1",
    scope: "deal:x",
    before: null,
    after: null,
    meta: null,
    ip: null,
    userAgent: null,
  });

  it("сворачиваются с числом и временем последнего; другая сторона или событие между ними — отдельные строки", () => {
    const masked = ru.app.operatorDeals.audit.actions["chat.contacts_masked"]!;
    const items = historyTimeline([
      event(1, "chat.contacts_masked", "CLIENT"),
      event(2, "chat.contacts_masked", "CLIENT"),
      event(3, "chat.contacts_masked", "CLIENT"),
      event(4, "chat.contacts_masked", "EXECUTOR"),
      event(5, "dispute.opened", "CLIENT"),
      event(6, "chat.contacts_masked", "CLIENT"),
    ]);
    expect(items.map((i) => i.title)).toEqual([masked, ru.deal.history.action["dispute.opened"], masked, `${masked} · 3 раза`]);
    expect(items[3]?.time).toBe(`${formatDateTime(new Date(at.getTime() + 3 * 60_000))} · ${ru.deal.history.actor.CLIENT}`);
  });
});

describe("мелочи экрана", () => {
  it("открытый спор — warn, решённый — нейтрально", () => {
    expect(disputeTone("OPEN")).toBe("warn");
    expect(disputeTone("RESOLVED")).toBe("neutral");
  });

  it("строка «с …»: только дата, пока этап тот же (его говорит чип); сделка ушла дальше — этап при открытии строчными", () => {
    expect(openedLine(at, "READY", "READY")).toBe("С 10 ноября 2026");
    expect(openedLine(at, "IN_PROGRESS", "READY")).toBe(`С 10 ноября 2026. Этап при открытии: ${ru.app.operatorDisputes.dealStatus.IN_PROGRESS.toLowerCase()}`);
  });
});

describe("previewState: расчёт раздела актуален, только пока сумма в поле та же", () => {
  const preview = { shareTiyn: 60_000_00n, masterTiyn: 1n, platformTiyn: 2n, refundTiyn: 3n };
  it("нет расчёта, свежий, устаревший (сумму правили, очистили)", () => {
    expect(previewState(null, 60_000_00n)).toBe("none");
    expect(previewState(preview, 60_000_00n)).toBe("fresh");
    expect(previewState(preview, 61_000_00n)).toBe("stale");
    expect(previewState(preview, null)).toBe("stale");
  });
});

describe("hoursOptions: чипы фильтра часов", () => {
  const values = (current: number) => hoursOptions(current).map((o) => o.value);
  it("сутки — без параметра в адресе; остальные — своим значением", () => {
    expect(values(24)).toEqual([null, "72", "168", "720"]);
    expect(values(72)).toEqual([null, "72", "168", "720"]);
  });
  it("значение не из списка — отдельный чип в конце", () => {
    expect(values(5)).toEqual([null, "72", "168", "720", "5"]);
    expect(hoursOptions(5).at(-1)?.label).toBe(ru.app.operatorDisputes.requests.custom(5));
  });
});
