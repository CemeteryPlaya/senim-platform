import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { inviteView, masterOffer, type OwnInvitable } from "./invite";

const t = ru.app.guest.executor.invite;

const own = (over: Partial<OwnInvitable> & { id: string; number: number }): OwnInvitable => ({ title: "Кухня", segment: "COMFORT", city: "Астана", furniture: "kitchen", invitation: null, ...over });
const master = { publicNumber: 9, segment: "COMFORT" as const, city: "Астана", specializations: ["kitchen", "wardrobe"] };

describe("inviteView: что показать покупателю на странице мастера", () => {
  it("не покупатель (гость, мастер) — ничего", () => {
    expect(inviteView({ executor: master, buyer: false, context: own({ id: "a", number: 1 }), own: [] })).toEqual({ kind: "none" });
  });

  it("заказ из адреса, тот же уровень — кнопка «Пригласить к заказу №N»", () => {
    const context = own({ id: "a", number: 7 });
    expect(inviteView({ executor: master, buyer: true, context, own: [context] })).toEqual({ kind: "context", label: t.action(7), requestId: "a" });
  });

  it("заказ из адреса: приглашение есть — состояние без кнопки; отказ мастера — своя строка", () => {
    for (const invitation of ["INVITED", "OFFERED"] as const) {
      const context = own({ id: "a", number: 7, invitation });
      expect(inviteView({ executor: master, buyer: true, context, own: [context] })).toEqual({ kind: "note", text: t.sent(7), requestId: "a" });
    }
    const declined = own({ id: "a", number: 7, invitation: "DECLINED" });
    expect(inviteView({ executor: master, buyer: true, context: declined, own: [declined] })).toEqual({ kind: "note", text: t.declined(7), requestId: "a" });
  });

  it("другой уровень — строка называет оба; у мастера уровня нет — общая строка", () => {
    const context = own({ id: "a", number: 7, segment: "PREMIUM" });
    expect(inviteView({ executor: master, buyer: true, context, own: [context] })).toEqual({ kind: "note", text: t.otherSegment("Комфорт", "Премиум"), requestId: "a" });
    expect(t.otherSegment("Эконом", "Комфорт")).toBe("Делает мебель уровня «Эконом», а в заявке — «Комфорт»");
    const c2 = own({ id: "a", number: 7 });
    expect(inviteView({ executor: { ...master, segment: null }, buyer: true, context: c2, own: [c2] })).toEqual({ kind: "note", text: t.otherSegmentAny, requestId: "a" });
  });

  it("без заказа в адресе: нет подходящих заказов — ничего; только другого уровня — строка; свободные — выбор в шторке", () => {
    expect(inviteView({ executor: master, buyer: true, context: null, own: [] })).toEqual({ kind: "none" });
    expect(inviteView({ executor: master, buyer: true, context: null, own: [own({ id: "p", number: 2, segment: "ECONOMY" })] })).toEqual({ kind: "note", text: t.otherSegment("Комфорт", "Эконом") });
    // Свои заявки разных уровней: какую назвать — неясно, строка без уровней.
    const two = [own({ id: "p", number: 2, segment: "ECONOMY" }), own({ id: "q", number: 3, segment: "PREMIUM" })];
    expect(inviteView({ executor: master, buyer: true, context: null, own: two })).toEqual({ kind: "note", text: t.otherSegmentAny });
    const view = inviteView({
      executor: master,
      buyer: true,
      context: null,
      own: [own({ id: "a", number: 7 }), own({ id: "b", number: 8, title: "Шкаф" }), own({ id: "c", number: 9, invitation: "INVITED" }), own({ id: "p", number: 2, segment: "ECONOMY" })],
    });
    expect(view).toEqual({
      kind: "pick",
      label: t.pick,
      options: [
        { requestId: "a", label: t.sheet.option(7, "Кухня") },
        { requestId: "b", label: t.sheet.option(8, "Шкаф") },
      ],
    });
  });

  it("другой город или нет такой мебели — предупреждение у кнопки, приглашать не мешает; в выборе — у заказа", () => {
    const far = own({ id: "a", number: 7, city: "Караганда", furniture: "office" });
    expect(inviteView({ executor: master, buyer: true, context: far, own: [far] })).toEqual({
      kind: "context",
      label: t.action(7),
      requestId: "a",
      doubt: "Мастер работает в другом городе: Астана. Среди работ, которые указал мастер, нет такой мебели. Он может не ответить.",
    });
    const near = own({ id: "b", number: 8, city: "г. Астана", furniture: null });
    const view = inviteView({ executor: master, buyer: true, context: null, own: [{ ...far, furniture: "kitchen" }, near] });
    expect(view).toEqual({
      kind: "pick",
      label: t.pick,
      options: [
        { requestId: "a", label: t.sheet.option(7, "Кухня"), doubt: "Мастер работает в другом городе: Астана. Он может не ответить." },
        { requestId: "b", label: t.sheet.option(8, "Кухня") },
      ],
    });
  });

  it("мастер уже прислал предложение — вместо приглашения одна кнопка «К предложению»", () => {
    const offer = { requestId: "a", offerId: "o1" };
    expect(inviteView({ executor: master, buyer: true, context: own({ id: "a", number: 7 }), own: [], offer })).toEqual({
      kind: "offer",
      label: t.toOffer,
      href: "/requests/a/offers/o1",
      offerId: "o1",
    });
  });

  it("предложение узнаём по адресу: своё, этого мастера и этой заявки; иначе — как будто параметра нет", () => {
    const states = [
      { offerId: "o1", requestId: "a", publicNumber: 9, status: "SENT" as const },
      { offerId: "o2", requestId: "b", publicNumber: 9, status: "DECLINED" as const },
      { offerId: "o3", requestId: "c", publicNumber: 5, status: "SENT" as const },
    ];
    const find = (requestId: string | null, offerId: string | null) => masterOffer(states, { publicNumber: 9, requestId, offerId })?.offerId ?? null;
    expect(find("a", "o1")).toBe("o1");
    // Отклонённое открывается по прямой ссылке с его экрана, но само приглашения не заменяет.
    expect(find("b", "o2")).toBe("o2");
    expect(find("b", null)).toBeNull();
    // Предложение есть, а в адресе только заявка — кнопка та же.
    expect(find("a", null)).toBe("o1");
    expect(find("a", "nope")).toBe("o1");
    // Чужой мастер, другая заявка, без заявки.
    expect(find("c", "o3")).toBeNull();
    expect(find("b", "o1")).toBeNull();
    expect(find(null, "o1")).toBeNull();
  });

  it("без заказа в адресе: все подходящие уже приглашены — «Приглашение отправлено»", () => {
    expect(inviteView({ executor: master, buyer: true, context: null, own: [own({ id: "c", number: 9, invitation: "OFFERED" })] })).toEqual({ kind: "note", text: t.sent(9) });
  });
});
