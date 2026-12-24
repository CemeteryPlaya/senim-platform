// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { masterRegister } from "@/i18n/ru/app/master-register";
import { edit, mount, submit, type Mounted } from "@/kit/test-utils";
import type { RegisterStep } from "./_parts/schema";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => ({ registerMasterAction: vi.fn(), forgetMasterChoiceAction: vi.fn() }));

import { initialAnswers } from "./_parts/steps";
import { RegisterWizard } from "./RegisterWizard";

/** Анкета в браузере: куда ведёт «Дальше» без почты и что остаётся во вкладке от введённых номеров. */

const t = masterRegister;
const KEY = "wizard-test";
const IIN = "910803300217";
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

const wizard = (step: RegisterStep, emailVerified: boolean) => (
  <RegisterWizard
    step={step}
    initial={initialAnswers()}
    origin="home"
    ownIinLast4={null}
    needsOwnIin
    fullName={null}
    emailVerified={emailVerified}
    email={null}
    keepsBuyer={false}
    isHome
    becomingMaster
    storageKey={KEY}
    device="mobile"
  />
);

/** Страница открыта и черновик вкладки прочитан (его читают в следующем кадре). */
async function open(step: RegisterStep, emailVerified = true): Promise<HTMLElement> {
  close();
  mounted = mount(wizard(step, emailVerified));
  await act(async () => void (await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))));
  return mounted.container;
}

/** Тот же экран на другом шаге: адрес меняется, состояние анкеты живёт. */
function go(step: RegisterStep) {
  act(() => mounted?.root.render(wizard(step, true)));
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
