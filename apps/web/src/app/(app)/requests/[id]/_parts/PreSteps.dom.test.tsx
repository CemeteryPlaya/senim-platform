// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, submit, type Mounted } from "@/kit/test-utils";
import { SUPPORT_HREF } from "../../../_shell/support";

const h = vi.hoisted(() => ({
  agree: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("../actions", () => ({
  agreeToOfferAction: h.agree,
  approveProjectAction: vi.fn(),
  markDepositPaidAction: vi.fn(),
  measurementNoDealAction: vi.fn(),
  requestProjectChangesAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: h.refresh, replace: vi.fn() }) }));
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: h.toast }));

import { AgreeButton, AgreeForm } from "./PreSteps";

const t = ru.identity.clientIdentity;
const buyer = ru.app.offer.identity;
const agree = ru.app.buyerPreContract.agree;
const NONE = { fullName: null, hasIin: false };
const FULL = { fullName: "Сапаров Ерлан", hasIin: true };

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const flush = () => act(async () => void (await Promise.resolve()));
const fullNameInput = () => document.querySelector<HTMLInputElement>('input[name="fullName"]');
const iinInput = () => document.querySelector<HTMLInputElement>('input[data-field="iin"]');
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement;

describe("согласие на оферту после замера", () => {
  it("с ФИО и ИИН — кнопка без окна; отказ IDENTITY_REQUIRED — тост «Укажите ФИО и ИИН» и обновление экрана", async () => {
    h.agree.mockResolvedValue({ ok: false, code: "VALIDATION", error: buyer.required, fieldErrors: { fullName: [t.fullNameRequired], iin: [t.iinRequired] } });
    mounted = mount(<AgreeButton requestId="r1" device="mobile" identity={FULL} />);
    act(() => button(agree.submit).click());
    await flush();
    await flush();
    expect(h.agree).toHaveBeenCalledWith({ requestId: "r1" });
    expect(h.toast.error).toHaveBeenCalledWith(buyer.required);
    expect(h.refresh).toHaveBeenCalled();
    expect(fullNameInput()).toBeNull();
  });

  it("без ФИО и ИИН — кнопка открывает окно с полями, фокус на поле ФИО", async () => {
    mounted = mount(<AgreeButton requestId="r1" device="mobile" identity={NONE} />);
    act(() => button(agree.submit).click());
    await flush();
    expect(document.body.textContent).toContain(buyer.lead);
    expect(document.body.textContent).not.toMatch(/договор(?!ит)/i);
    expect(document.activeElement).toBe(fullNameInput());
    expect(iinInput()).not.toBeNull();
    expect(button(agree.identity.submit)).toBeDefined();
  });

  it("форма: ФИО и ИИН уходят в действие; успех — экран сделки", async () => {
    h.agree.mockResolvedValue({ ok: true, data: { dealId: "d1" } });
    mounted = mount(<AgreeForm requestId="r1" device="mobile" identity={NONE} />);
    submit(document.querySelector("form") as HTMLFormElement);
    await flush();
    await flush();
    expect(Object.keys(h.agree.mock.calls[0]![0]).sort()).toEqual(["fullName", "iin", "requestId"]);
    expect(h.push).toHaveBeenCalledWith("/deals/d1");
  });

  it("форма: «ИИН уже указан» — у поля, со ссылкой «Написать в поддержку», без общей плашки", async () => {
    h.agree.mockResolvedValue({ ok: false, code: "CONFLICT", error: t.iinTaken, fieldErrors: { iin: [t.iinTaken] } });
    mounted = mount(<AgreeForm requestId="r1" device="mobile" identity={NONE} />);
    submit(document.querySelector("form") as HTMLFormElement);
    await flush();
    await flush();
    expect([...document.querySelectorAll("a")].find((a) => a.textContent === t.supportLink)?.getAttribute("href")).toBe(SUPPORT_HREF);
    expect(document.body.textContent?.split(t.iinTaken).length).toBe(2);
  });
});
