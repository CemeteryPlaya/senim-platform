// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";
import type { BuyerIdentity } from "../../../../../_parts/buyer-identity";
import { SUPPORT_HREF } from "../../../../../_shell/support";

const h = vi.hoisted(() => ({
  accept: vi.fn(),
  propose: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("../actions", () => ({ acceptPriceAction: h.accept, proposePriceAction: h.propose, chooseOfferAction: vi.fn(), withdrawPriceAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: h.refresh, replace: vi.fn() }) }));
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: h.toast }));

import { AcceptButton, AcceptForm, ProposeButton, ProposeForm } from "./OfferActions";

const t = ru.identity.clientIdentity;
const buyer = ru.app.offer.identity;
const NONE: BuyerIdentity = { fullName: null, hasIin: false };
const NAME_ONLY = { fullName: "Сапаров Ерлан", hasIin: false };
const FULL = { fullName: "Сапаров Ерлан", hasIin: true };
const REQUIRED = { ok: false, code: "VALIDATION", error: buyer.required, fieldErrors: { fullName: [t.fullNameRequired], iin: [t.iinRequired] } };
const TAKEN = { ok: false, code: "CONFLICT", error: t.iinTaken, fieldErrors: { iin: [t.iinTaken] } };

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const flush = () => act(async () => void (await Promise.resolve()));
const root = () => (mounted as Mounted).container;
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"], input[data-field="${name}"]:not([type=hidden])`);
const visibleIin = () => document.querySelector<HTMLInputElement>('input[data-field="iin"]');
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
async function submitForm() {
  submit(document.querySelector("form") as HTMLFormElement);
  await flush();
  await flush();
}

describe("форма «Принять цену» у покупателя без ФИО и ИИН", () => {
  const acceptForm = (identity = NONE) => mount(<AcceptForm device="mobile" offerId="o1" proposalId="p1" identity={identity} />);

  it("без данных — строка «Нужны для оферты…» (без слова «договор»), поле ФИО и поле ИИН", () => {
    mounted = acceptForm();
    expect(root().textContent).toContain(buyer.lead);
    expect(root().textContent).not.toMatch(/договор/i);
    expect(input("fullName")).not.toBeNull();
    expect(visibleIin()).not.toBeNull();
  });

  it("ФИО записано — ФИО текстом, только поле ИИН; в действие уходит только ИИН", async () => {
    h.accept.mockResolvedValue({ ok: true, data: { dealId: "d1" } });
    mounted = acceptForm(NAME_ONLY);
    expect(input("fullName")).toBeNull();
    expect(root().textContent).toContain("Сапаров Ерлан");
    expect(visibleIin()).not.toBeNull();
    await submitForm();
    expect(Object.keys(h.accept.mock.calls[0]![0]).sort()).toEqual(["iin", "offerId", "proposalId"]);
    expect(h.push).toHaveBeenCalledWith("/deals/d1");
  });

  it("ошибки у полей — общей плашки нет; «ИИН уже указан» — под полем ссылка «Написать в поддержку»", async () => {
    h.accept.mockResolvedValue(TAKEN);
    mounted = acceptForm();
    await submitForm();
    const link = [...document.querySelectorAll("a")].find((a) => a.textContent === t.supportLink);
    expect(link?.getAttribute("href")).toBe(SUPPORT_HREF);
    // Текст ошибки один раз — у поля, без второй плашки.
    expect(root().textContent?.split(t.iinTaken).length).toBe(2);
  });

  it("другие ошибки ИИН — без ссылки в поддержку", async () => {
    h.accept.mockResolvedValue({ ok: false, code: "VALIDATION", error: t.iinInvalid, fieldErrors: { iin: [t.iinInvalid] } });
    mounted = acceptForm();
    await submitForm();
    expect(root().textContent).toContain(t.iinInvalid);
    expect(root().textContent).not.toContain(t.supportLink);
  });

  it("отказ без поля (экран устарел) — общей плашкой", async () => {
    h.accept.mockResolvedValue({ ok: false, code: "CONFLICT", error: ru.app.offer.errors.changed });
    mounted = acceptForm();
    await submitForm();
    expect(root().textContent).toContain(ru.app.offer.errors.changed);
  });
});

describe("кнопка «Принять цену»", () => {
  // Шторка (телефон) по умолчанию ставит фокус на себя, диалог — на первый элемент управления: проверяются оба.
  it.each(["mobile", "desktop"] as const)("без данных — окно с полями, фокус на первом поле (ФИО): %s", async (device) => {
    mounted = mount(<AcceptButton device={device} offerId="o1" proposalId="p1" label="Принять 500 000 ₸" confirmTitle="Принять?" confirmDescription="Цена" identity={NONE} />);
    act(() => button("Принять 500 000 ₸").click());
    await flush();
    expect(input("fullName")).not.toBeNull();
    expect(document.activeElement).toBe(input("fullName"));
  });

  it.each(["mobile", "desktop"] as const)("ФИО записано — фокус на поле ИИН: %s", async (device) => {
    mounted = mount(<AcceptButton device={device} offerId="o1" proposalId="p1" label="Принять" confirmTitle="Принять?" confirmDescription="Цена" identity={NAME_ONLY} />);
    act(() => button("Принять").click());
    await flush();
    expect(document.activeElement).toBe(visibleIin());
  });

  it("с данными — подтверждение без полей; отказ IDENTITY_REQUIRED — тост «Укажите ФИО и ИИН» и обновление экрана", async () => {
    h.accept.mockResolvedValue(REQUIRED);
    mounted = mount(<AcceptButton device="desktop" offerId="o1" proposalId="p1" label="Принять 500 000 ₸" confirmTitle="Принять?" confirmDescription="Цена" identity={FULL} />);
    act(() => button("Принять 500 000 ₸").click());
    await flush();
    expect(input("fullName")).toBeNull();
    expect(visibleIin()).toBeNull();
    act(() => button(ru.app.offer.acceptConfirm.confirm).click());
    await flush();
    await flush();
    expect(h.accept).toHaveBeenCalledWith({ offerId: "o1", proposalId: "p1" });
    expect(h.toast.error).toHaveBeenCalledWith(buyer.required);
    expect(h.refresh).toHaveBeenCalled();
  });
});

describe("форма своей цены", () => {
  const proposeForm = (identity: BuyerIdentity) => mount(<ProposeForm device="mobile" offerId="o1" identity={identity} onDone={() => undefined} />);

  it("без данных — под суммой поля ФИО и ИИН; с данными — только сумма", () => {
    mounted = proposeForm(NONE);
    expect(input("fullName")).not.toBeNull();
    expect(visibleIin()).not.toBeNull();
    mounted.unmount();
    mounted = proposeForm(FULL);
    expect(input("fullName")).toBeNull();
    expect(visibleIin()).toBeNull();
    expect(root().textContent).not.toContain(buyer.lead);
  });

  it("форма без полей раскрывает их, когда ответ несёт ошибки у ФИО и ИИН; плашки нет", async () => {
    h.propose.mockResolvedValue(REQUIRED);
    mounted = proposeForm(FULL);
    await submitForm();
    expect(input("fullName")).not.toBeNull();
    expect(visibleIin()).not.toBeNull();
    expect(root().textContent).toContain(t.fullNameRequired);
    expect(root().textContent).not.toContain(buyer.required);
  });

  it("окно своей цены у покупателя без данных — фокус на первом поле (сумма)", async () => {
    mounted = mount(<ProposeButton device="mobile" offerId="o1" primary description="Цена мастера" identity={NONE} />);
    act(() => button(ru.app.offer.actions.propose).click());
    await flush();
    expect(document.activeElement).toBe(document.querySelector('input[data-field="amount"]'));
    expect(input("fullName")).not.toBeNull();
  });

  it("«ИИН уже указан» — ссылка в поддержку под полем ИИН", async () => {
    h.propose.mockResolvedValue(TAKEN);
    mounted = proposeForm(NONE);
    await submitForm();
    expect([...document.querySelectorAll("a")].some((a) => a.textContent === t.supportLink)).toBe(true);
  });
});
