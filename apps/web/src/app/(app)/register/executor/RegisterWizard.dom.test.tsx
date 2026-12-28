// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { masterRegister } from "@/i18n/ru/app/master-register";
import { identity } from "@/i18n/ru/identity";
import { edit, mount, submit, type Mounted } from "@/kit/test-utils";
import { testIin } from "@/seed/kz-id";
import type { RegisterStep } from "./_parts/schema";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
const actions = vi.hoisted(() => ({ registerMasterAction: vi.fn(), forgetMasterChoiceAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

import { draftKey } from "./_parts/draft-storage";
import { initialAnswers } from "./_parts/steps";
import { ForgetDraft } from "./ForgetDraft";
import { RegisterWizard } from "./RegisterWizard";

/** Анкета в браузере: куда ведёт «Дальше» без почты и что остаётся во вкладке от введённых номеров. */

const t = masterRegister;
const KEY = "wizard-test";
const IIN = testIin("910803", 3, 21);
const BIN = "210140000169";

let mounted: Mounted | null = null;
beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  close();
  vi.clearAllMocks();
});

function close() {
  mounted?.unmount();
  mounted = null;
}

/** ИИН личности: ещё не записан (по умолчанию) или записан — тогда можно ли его заменить. */
type Recorded = { last4: string; canChange: boolean } | null;

const wizard = (step: RegisterStep, emailVerified: boolean, recorded: Recorded = null) => (
  <RegisterWizard
    step={step}
    initial={initialAnswers()}
    origin="home"
    ownIinLast4={recorded?.last4 ?? null}
    needsOwnIin={recorded === null}
    canChangeIin={recorded?.canChange ?? false}
    fullName={null}
    emailVerified={emailVerified}
    email={null}
    keepsBuyer={false}
    noNewOrders={false}
    isHome
    becomingMaster
    storageKey={KEY}
    device="mobile"
  />
);

/** Страница открыта и черновик вкладки прочитан (его читают в следующем кадре). */
async function open(step: RegisterStep, emailVerified = true, recorded: Recorded = null): Promise<HTMLElement> {
  close();
  mounted = mount(wizard(step, emailVerified, recorded));
  await act(async () => void (await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))));
  return mounted.container;
}

/** Тот же экран на другом шаге: адрес меняется, состояние анкеты живёт. */
function go(step: RegisterStep, recorded: Recorded = null) {
  act(() => mounted?.root.render(wizard(step, true, recorded)));
}

const choose = (c: HTMLElement, form: string) => act(() => c.querySelector<HTMLInputElement>(`input[value="${form}"]`)?.click());
const next = (c: HTMLElement) => submit(c.querySelector("form") as HTMLFormElement);
/** Поле номера: видимое, с маской (имя — у скрытого поля рядом). */
const numberField = (c: HTMLElement, name: string) => c.querySelector<HTMLInputElement>(`input[data-field="${name}"]`) as HTMLInputElement;

describe("«Дальше» с первого шага", () => {
  it("почты нет — экран почты с возвратом на шаг 2; есть — сразу шаг 2", async () => {
    const c = await open("form", false);
    choose(c, "SELF_EMPLOYED");
    next(c);
    expect(router.push).toHaveBeenLastCalledWith("/email?next=%2Fregister%2Fexecutor%3Fstep%3Dname");

    next(await open("form"));
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=name");
  });
});

describe("«Назад» браузера с экрана почты", () => {
  // Браузер показывает прежний ответ сервера: в нём почта ещё не подтверждена.
  it("черновик есть, почты в ответе нет — страница спрашивает сервер заново; первый заход и подтверждённая почта — нет", async () => {
    choose(await open("form", false), "IP");
    expect(router.refresh).not.toHaveBeenCalled();
    await open("form", false);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // Ответ сервера: почта подтверждена — «Дальше» ведёт на шаг 2, а не снова на экран почты.
    act(() => mounted?.root.render(wizard("form", true)));
    next(mounted?.container as HTMLElement);
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=name");
    await open("form");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("«Введите номер снова» после перезагрузки", () => {
  it("свой ИИН ввели — плашка есть, цифр во вкладке нет; не вводили — плашки нет", async () => {
    choose(await open("form"), "SELF_EMPLOYED");
    const c = await open("name");
    expect(c.textContent).not.toContain(t.name.ownIinNotSaved);

    edit(numberField(c, "ownIin"), IIN);
    expect(numberField(c, "ownIin").value.replace(/\D/g, "")).toBe(IIN);
    // Пока номер на экране, вводить его снова не просим.
    expect(c.textContent).not.toContain(t.name.ownIinNotSaved);
    expect(window.sessionStorage.getItem(KEY)).not.toContain(IIN.slice(0, 6));

    expect((await open("name")).textContent).toContain(t.name.ownIinNotSaved);
    // Признак переживает и вторую перезагрузку.
    expect((await open("name")).textContent).toContain(t.name.ownIinNotSaved);
  });

  it("ввели БИН как ТОО, затем выбрали «Самозанятый»: ИИН не вводили — про ИИН не говорим, у ТОО — говорим", async () => {
    choose(await open("form"), "TOO");
    edit(numberField(await open("name"), "binIin"), BIN);
    go("form");
    choose(mounted?.container as HTMLElement, "SELF_EMPLOYED");

    expect((await open("name")).textContent).not.toContain(t.name.ownIinNotSaved);

    choose(await open("form"), "TOO");
    expect((await open("name")).textContent).toContain(t.name.numbersNotSaved);
  });
});

describe("ИИН уже записан: «Указать другой ИИН» (ADR-021)", () => {
  const recorded = { last4: "1234", canChange: true };
  const KEEP = t.name.ownIinKeep(recorded.last4);
  const person = identity.clientIdentity;
  const button = (c: HTMLElement, text: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === text);
  const press = (c: HTMLElement, text: string) => act(() => button(c, text)?.click());
  /** Шаг 2 самозанятого с заполненным ФИО. */
  async function nameStep(at: Recorded = recorded): Promise<HTMLElement> {
    choose(await open("form", true, at), "SELF_EMPLOYED");
    go("name", at);
    const c = mounted?.container as HTMLElement;
    edit(c.querySelector<HTMLInputElement>('input[name="legalName"]') as HTMLInputElement, "Сапаров Ерлан");
    router.push.mockClear();
    return c;
  }

  /** Со второго шага на последний: город и опыт заполнены. */
  function toCheck(c: HTMLElement) {
    go("place", recorded);
    edit(c.querySelector<HTMLInputElement>('input[name="city"]') as HTMLInputElement, "Астана");
    edit(c.querySelector<HTMLInputElement>('input[name="yearsExperience"]') as HTMLInputElement, "5");
    go("check", recorded);
  }

  it("поле открывается кнопкой и получает фокус; пустым и неверным дальше не пускает; верный номер — в сводке", async () => {
    const c = await nameStep();
    expect(c.textContent).toContain("•••• 1234");
    expect(numberField(c, "ownIin")).toBeNull();

    press(c, t.name.ownIinReplace);
    expect(document.activeElement).toBe(numberField(c, "ownIin"));
    next(c);
    expect(router.push).not.toHaveBeenCalled();
    expect(c.textContent).toContain(person.iinRequired);

    edit(numberField(c, "ownIin"), IIN);
    expect(c.textContent).not.toContain(person.iinRequired);
    next(c);
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=place");
  });

  it("«Оставить прежний»: ошибка снята, набранное забыто, фокус на кнопке, дальше — с прежним", async () => {
    const c = await nameStep();
    press(c, t.name.ownIinReplace);
    next(c);
    press(c, KEEP);
    expect(c.textContent).not.toContain(person.iinRequired);
    expect(document.activeElement).toBe(button(c, t.name.ownIinReplace));
    next(c);
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=place");

    press(c, t.name.ownIinReplace);
    edit(numberField(c, "ownIin"), IIN);
    press(c, KEEP);
    press(c, t.name.ownIinReplace);
    expect(numberField(c, "ownIin").value).toBe("");
  });

  it("перезагрузка посреди замены: поле открыто, просим ввести снова; после «Оставить прежний» — закрыто", async () => {
    const c = await nameStep();
    press(c, t.name.ownIinReplace);
    edit(numberField(c, "ownIin"), IIN);
    expect(window.sessionStorage.getItem(KEY)).not.toContain(IIN.slice(0, 6));

    const again = await open("name", true, recorded);
    expect(numberField(again, "ownIin").value).toBe("");
    expect(again.textContent).toContain(t.name.ownIinNotSaved);
    press(again, KEEP);
    expect(again.textContent).not.toContain(t.name.ownIinNotSaved);

    const third = await open("name", true, recorded);
    expect(numberField(third, "ownIin")).toBeNull();
    expect(third.textContent).not.toContain(t.name.ownIinNotSaved);
  });

  it("страница ушла посреди отправки (сессия истекла, перезагрузка): поле снова открыто, с прежним ИИН анкета не уйдёт", async () => {
    const c = await nameStep();
    press(c, t.name.ownIinReplace);
    edit(numberField(c, "ownIin"), IIN);
    toCheck(c);
    // Сводка — с новым номером, а не с записанным.
    expect(c.textContent).toContain(`•••• ${IIN.slice(-4)}`);
    expect(c.textContent).not.toContain("•••• 1234");
    actions.registerMasterAction.mockReturnValue(new Promise(() => {}));
    next(c);
    await act(async () => {});
    expect(actions.registerMasterAction).toHaveBeenCalledTimes(1);

    router.replace.mockClear();
    const again = await open("check", true, recorded);
    // Номера нет — шаг проверки не открывается, адрес возвращается на шаг названия.
    expect(router.replace).toHaveBeenLastCalledWith("/register/executor?step=name");
    expect(numberField(again, "ownIin").value).toBe("");
    expect(again.textContent).toContain(t.name.ownIinNotSaved);
  });

  it("анкету приняли — черновик забыт (только свой)", () => {
    window.sessionStorage.setItem(draftKey("u1"), "{}");
    window.sessionStorage.setItem(draftKey("u2"), "{}");
    mounted = mount(<ForgetDraft storageKey={draftKey("u1")} />);
    expect(window.sessionStorage.getItem(draftKey("u1"))).toBeNull();
    expect(window.sessionStorage.getItem(draftKey("u2"))).toBe("{}");
  });

  it("сервис отказал «сейчас не изменить»: поле сменилось строкой, причина под ней, фокус на месте, а не в начале страницы", async () => {
    const c = await nameStep();
    press(c, t.name.ownIinReplace);
    edit(numberField(c, "ownIin"), IIN);
    toCheck(c);
    actions.registerMasterAction.mockResolvedValue({ ok: false, code: "CONFLICT", error: person.locked, fieldErrors: { ownIin: [person.locked] } });
    next(c);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=name");
    go("name", recorded);
    expect(document.activeElement).toBe(numberField(c, "ownIin"));

    // Страница спросила сервер заново: ИИН уже в сделке, менять нельзя.
    go("name", { ...recorded, canChange: false });
    expect(numberField(c, "ownIin")).toBeNull();
    expect(c.textContent).toContain("•••• 1234");
    expect(c.textContent).toContain(person.locked);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain(person.locked);
  });

  it("менять уже нельзя (ИИН в сделке) — кнопки нет, набранное раньше дальше не мешает", async () => {
    const c = await nameStep();
    press(c, t.name.ownIinReplace);
    edit(numberField(c, "ownIin"), "123");
    const locked = { ...recorded, canChange: false };
    go("name", locked);
    expect(numberField(c, "ownIin")).toBeNull();
    expect(button(c, t.name.ownIinReplace)).toBeUndefined();
    next(c);
    expect(router.push).toHaveBeenLastCalledWith("/register/executor?step=place");
  });

  it("первый ИИН записался, а отказал следующий шаг: поле с набранным остаётся на экране", async () => {
    choose(await open("form"), "SELF_EMPLOYED");
    go("name");
    const c = mounted?.container as HTMLElement;
    edit(numberField(c, "ownIin"), IIN);
    go("name", { last4: IIN.slice(-4), canChange: true });
    expect(numberField(c, "ownIin").value.replace(/\D/g, "")).toBe(IIN);
  });
});
