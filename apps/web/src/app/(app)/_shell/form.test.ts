import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import type { ActionResult } from "@/platform/action";
import {
  clearedByEdit,
  fieldNameOf,
  firstInvalid,
  formDataToInput,
  LEAVE_TIMEOUT_MS,
  outcomeOf,
  runSubmit,
  submitterOf,
  type FieldLike,
  type SubmitEnv,
  type SubmitState,
} from "./form";

const here = { pathname: "/masters/7", search: "?tab=works" };

describe("outcomeOf: ответ действия → состояние формы", () => {
  it("успех отдаёт данные", () => {
    const result: ActionResult<{ id: string }> = { ok: true, data: { id: "1" } };
    expect(outcomeOf(result, here)).toEqual({ kind: "success", data: { id: "1" } });
  });

  it("UNAUTHENTICATED уводит на вход с возвратом на этот экран", () => {
    const result: ActionResult<never> = { ok: false, code: "UNAUTHENTICATED", error: "Войдите" };
    expect(outcomeOf(result, here)).toEqual({
      kind: "leave",
      href: `/login?next=${encodeURIComponent("/masters/7?tab=works")}`,
    });
  });

  it("CONSENT_REQUIRED уводит на экран согласия с тем же возвратом", () => {
    const result: ActionResult<never> = { ok: false, code: "CONSENT_REQUIRED", error: "Нужно согласие" };
    expect(outcomeOf(result, here)).toEqual({
      kind: "leave",
      href: `/consent?next=${encodeURIComponent("/masters/7?tab=works")}`,
    });
  });

  it("CONSENT_REQUIRED с шага имени: возврат — next шага, а не он сам (next в next не вкладывается)", () => {
    const result: ActionResult<never> = { ok: false, code: "CONSENT_REQUIRED", error: "x" };
    const next = "/deals/1";
    expect(outcomeOf(result, { pathname: "/welcome", search: `?next=${encodeURIComponent(next)}` })).toEqual({
      kind: "leave",
      href: `/consent?next=${encodeURIComponent(next)}`,
    });
    // Без next — без параметра; чужой next отбрасывается.
    expect(outcomeOf(result, { pathname: "/welcome", search: "" })).toEqual({ kind: "leave", href: "/consent" });
    expect(outcomeOf(result, { pathname: "/welcome", search: "?next=%2F%2Fevil.example" })).toEqual({ kind: "leave", href: "/consent" });
    // Экран почты — не шаг входа: возврат — на него самого (с его next), как с любой страницы.
    const email = `/email?next=${encodeURIComponent(next)}`;
    expect(outcomeOf(result, { pathname: "/email", search: `?next=${encodeURIComponent(next)}` })).toEqual({
      kind: "leave",
      href: `/consent?next=${encodeURIComponent(email)}`,
    });
    const unauth: ActionResult<never> = { ok: false, code: "UNAUTHENTICATED", error: "x" };
    expect(outcomeOf(unauth, { pathname: "/welcome", search: `?next=${encodeURIComponent(next)}` })).toEqual({
      kind: "leave",
      href: `/login?next=${encodeURIComponent(next)}`,
    });
  });

  it("смена имени (/welcome?change=1): сессия истекла или нужно согласие — после входа возврат в «Мои данные»", () => {
    const here = { pathname: "/welcome", search: "?change=1" };
    const unauth: ActionResult<never> = { ok: false, code: "UNAUTHENTICATED", error: "x" };
    expect(outcomeOf(unauth, here)).toEqual({ kind: "leave", href: `/login?next=${encodeURIComponent("/profile/data")}` });
    const consent: ActionResult<never> = { ok: false, code: "CONSENT_REQUIRED", error: "x" };
    expect(outcomeOf(consent, here)).toEqual({ kind: "leave", href: `/consent?next=${encodeURIComponent("/profile/data")}` });
  });

  it("уже на экране входа: next не добавляется (нет петли)", () => {
    const result: ActionResult<never> = { ok: false, code: "UNAUTHENTICATED", error: "x" };
    expect(outcomeOf(result, { pathname: "/login", search: "?next=%2Fdeals" })).toEqual({ kind: "leave", href: "/login" });
  });

  it("возврат с чужим адресом отбрасывается (без next)", () => {
    const result: ActionResult<never> = { ok: false, code: "UNAUTHENTICATED", error: "x" };
    expect(outcomeOf(result, { pathname: "//evil.example", search: "" })).toEqual({ kind: "leave", href: "/login" });
  });

  it("прочие ошибки остаются на экране: текст и первое сообщение по каждому полю", () => {
    const result: ActionResult<never> = {
      ok: false,
      code: "VALIDATION",
      error: "Проверьте поля",
      fieldErrors: { phone: ["Неверный номер", "Второе"], code: [] },
    };
    expect(outcomeOf(result, here)).toEqual({
      kind: "error",
      error: "Проверьте поля",
      fieldErrors: { phone: "Неверный номер" },
    });
  });

  it("без fieldErrors — пустой объект", () => {
    const result: ActionResult<never> = { ok: false, code: "INTERNAL", error: "Сбой" };
    expect(outcomeOf(result, here)).toEqual({ kind: "error", error: "Сбой", fieldErrors: {} });
  });
});

describe("formDataToInput", () => {
  it("поля формы → простой объект", () => {
    const data = new FormData();
    data.set("phone", "+77001234567");
    data.set("next", "/");
    expect(formDataToInput(data)).toEqual({ phone: "+77001234567", next: "/" });
  });

  it("пустое поле файла (File размером 0 — файл не выбран) не передаётся; выбранный файл — передаётся", () => {
    const data = new FormData();
    data.set("bankDocNumber", "Б-1");
    data.set("scan", new File([], "", { type: "application/octet-stream" }));
    expect(formDataToInput(data)).toEqual({ bankDocNumber: "Б-1" });
    const scan = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "scan.pdf", { type: "application/pdf" });
    data.set("scan", scan);
    expect(formDataToInput(data)).toEqual({ bankDocNumber: "Б-1", scan });
  });
});

describe("submitterOf: кнопка, которой отправили форму", () => {
  it("button и input — отправитель", () => {
    const button = { tagName: "BUTTON", name: "intent", value: "again" };
    expect(submitterOf({ submitter: button })).toBe(button);
    const input = { tagName: "input" };
    expect(submitterOf({ submitter: input })).toBe(input);
  });

  it("нет отправителя (Enter в поле без кнопки, старый браузер) или чужой элемент — null", () => {
    expect(submitterOf({ submitter: null })).toBeNull();
    expect(submitterOf({})).toBeNull();
    expect(submitterOf(null)).toBeNull();
    expect(submitterOf({ submitter: { tagName: "DIV" } })).toBeNull();
    expect(submitterOf({ submitter: "button" })).toBeNull();
  });
});

describe("runSubmit: отправка формы useActionForm", () => {
  /** Состояние формы, как его держит хук: занятость (ref) и последние значения pending / error / fieldErrors. */
  function state() {
    const s = { busy: { current: false }, pending: false, error: null as string | null, fieldErrors: {} as Record<string, string> };
    const set: SubmitState = {
      busy: s.busy,
      setPending: (v) => (s.pending = v),
      setError: (v) => (s.error = v),
      setFieldErrors: (v) => (s.fieldErrors = v),
    };
    return { s, set };
  }
  /** Окружение формы: куда уходит и подписка на pageshow (тест сам вызывает `pageshow(persisted)`). */
  function environment() {
    const listeners = new Set<(persisted: boolean) => void>();
    const env: SubmitEnv = {
      here: () => here,
      leave: vi.fn<(href: string) => void>(),
      onPageShow: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    return { env, pageshow: (persisted: boolean) => [...listeners].forEach((l) => l(persisted)), listeners };
  }
  const { env } = environment();

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const unauthenticated = async (): Promise<ActionResult<never>> => ({ ok: false, code: "UNAUTHENTICATED", error: "x" });

  it("уход на вход (UNAUTHENTICATED): адрес передан, форма остаётся занятой, повтор не вызывает действие", async () => {
    const { s, set } = state();
    const { env: e } = environment();
    const action = vi.fn(unauthenticated);
    await runSubmit(action, {}, set, e, new FormData());
    expect(e.leave).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/masters/7?tab=works")}`);
    expect(s).toMatchObject({ pending: true, error: null });
    expect(s.busy.current).toBe(true);
    await runSubmit(action, {}, set, e, new FormData());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("переход не состоялся: через LEAVE_TIMEOUT_MS форма снова свободна, подписка на pageshow снята", async () => {
    const { s, set } = state();
    const { env: e, listeners } = environment();
    await runSubmit(unauthenticated, {}, set, e, new FormData());
    vi.advanceTimersByTime(LEAVE_TIMEOUT_MS - 1);
    expect(s.busy.current).toBe(true);
    vi.advanceTimersByTime(1);
    expect(s.busy.current).toBe(false);
    expect(s.pending).toBe(false);
    expect(listeners.size).toBe(0);
    expect(LEAVE_TIMEOUT_MS).toBe(10_000);
  });

  it("возврат из bfcache (pageshow persisted) — форма свободна сразу; pageshow без persisted — нет", async () => {
    const { s, set } = state();
    const { env: e, pageshow, listeners } = environment();
    await runSubmit(async (): Promise<ActionResult<never>> => redirect("/"), {}, set, e, new FormData());
    pageshow(false);
    expect(s.busy.current).toBe(true);
    pageshow(true);
    expect(s.busy.current).toBe(false);
    expect(s.pending).toBe(false);
    expect(listeners.size).toBe(0);
    // Таймер первого ухода снят: в свой срок он не освобождает следующую отправку.
    vi.advanceTimersByTime(LEAVE_TIMEOUT_MS / 2);
    await runSubmit(unauthenticated, {}, set, e, new FormData());
    vi.advanceTimersByTime(LEAVE_TIMEOUT_MS / 2);
    expect(s.busy.current).toBe(true);
    vi.advanceTimersByTime(LEAVE_TIMEOUT_MS / 2);
    expect(s.busy.current).toBe(false);
  });

  it("действие сделало redirect(): ошибки нет, форма остаётся занятой, повтор не вызывает действие", async () => {
    const { s, set } = state();
    const action = vi.fn(async (): Promise<ActionResult<never>> => redirect("/consent"));
    await runSubmit(action, {}, set, env, new FormData());
    expect(s.error).toBeNull();
    expect(s.pending).toBe(true);
    expect(s.busy.current).toBe(true);
    await runSubmit(action, {}, set, env, new FormData());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("сбой транспорта: текст сбоя связи и форма снова свободна", async () => {
    const { s, set } = state();
    const action = vi.fn(async (): Promise<ActionResult<never>> => {
      throw new Error("network");
    });
    await runSubmit(action, {}, set, { ...env, online: () => true }, new FormData());
    expect(s.error).toBe(ru.app.kit.network.failed);
    expect(s.pending).toBe(false);
    expect(s.busy.current).toBe(false);
  });

  it("сети нет (navigator.onLine === false): «Нет связи…», введённое остаётся, повтор возможен", async () => {
    const { s, set } = state();
    const action = vi.fn(async (): Promise<ActionResult<never>> => {
      throw new Error("Failed to fetch");
    });
    await runSubmit(action, {}, set, { ...env, online: () => false }, new FormData());
    expect(s.error).toBe(ru.app.kit.network.offline);
    expect(s.fieldErrors).toEqual({});
    expect(s.busy.current).toBe(false);
    await runSubmit(action, {}, set, { ...env, online: () => false }, new FormData());
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("устаревшая вкладка (сайт выложен заново): перезагрузка, форма занята до неё; повтор в 30 с — «Сайт обновился», форма свободна", async () => {
    const { s, set } = state();
    const { env: e } = environment();
    const saved = new Map<string, string>();
    const reload = vi.fn();
    const stale = { storage: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) }, reload, now: () => 5_000_000 };
    const action = vi.fn(async (): Promise<ActionResult<never>> => {
      throw new UnrecognizedActionError("Server Action was not found on the server");
    });
    await runSubmit(action, {}, set, { ...e, stale }, new FormData());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ error: null, pending: true });
    expect(s.busy.current).toBe(true);
    await runSubmit(action, {}, set, { ...e, stale }, new FormData());
    expect(action).toHaveBeenCalledTimes(1);

    // Перезагрузка не состоялась (или страница перезагрузилась, а сбой повторился в пределах 30 с): текст и кнопка «Обновить».
    vi.advanceTimersByTime(LEAVE_TIMEOUT_MS);
    expect(s.busy.current).toBe(false);
    await runSubmit(action, {}, set, { ...e, stale }, new FormData());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ error: ru.app.kit.stale.text, pending: false });
    expect(s.busy.current).toBe(false);
  });

  it("ошибка у поля: текст и поле, форма свободна", async () => {
    const { s, set } = state();
    const action = vi.fn(async (): Promise<ActionResult<never>> => ({ ok: false, code: "VALIDATION", error: "e", fieldErrors: { code: ["x"] } }));
    await runSubmit(action, {}, set, env, new FormData());
    expect(s).toMatchObject({ error: "e", fieldErrors: { code: "x" }, pending: false });
    expect(s.busy.current).toBe(false);
  });

  it("успех: onSuccess с данными, форма свободна", async () => {
    const { s, set } = state();
    const onSuccess = vi.fn();
    await runSubmit(async () => ({ ok: true, data: 7 }), { onSuccess }, set, env, new FormData());
    expect(onSuccess).toHaveBeenCalledWith(7);
    expect(s.pending).toBe(false);
  });
});

/** Поле формы без DOM: имя, тип и атрибуты. */
function field(name: string, attrs: Record<string, string> = {}, type = "text", disabled = false): FieldLike & { id: string } {
  return { id: `${name}/${type}`, name, type, disabled, getAttribute: (attr) => attrs[attr] ?? null };
}

describe("ошибки у полей: правка снимает ошибку", () => {
  it("имя поля — name, у видимого поля с маской — data-field; не поле — null", () => {
    expect(fieldNameOf(field("phone"))).toBe("phone");
    expect(fieldNameOf(field("", { "data-field": "price" }))).toBe("price");
    expect(fieldNameOf(field(""))).toBeNull();
    expect(fieldNameOf(null)).toBeNull();
    expect(fieldNameOf({})).toBeNull();
  });

  it("правка поля с ошибкой снимает её; общая ошибка с тем же текстом — тоже", () => {
    const fieldErrors = { price: "Укажите цену", days: "Укажите срок" };
    expect(clearedByEdit("Укажите цену", fieldErrors, "price")).toEqual({ error: null, fieldErrors: { days: "Укажите срок" } });
  });

  it("общая ошибка о другом (лимит, другое поле) остаётся", () => {
    expect(clearedByEdit("Слишком часто", { code: "Код не подошёл" }, "code")).toEqual({ error: "Слишком часто", fieldErrors: {} });
    expect(clearedByEdit("Укажите цену", { price: "Укажите цену", days: "Укажите срок" }, "days")).toEqual({
      error: "Укажите цену",
      fieldErrors: { price: "Укажите цену" },
    });
  });

  it("«Проверьте заполнение полей» уходит с последней ошибкой у поля, а не раньше", () => {
    const { invalid } = ru.common.errors;
    expect(clearedByEdit(invalid, { price: "Укажите цену", days: "Укажите срок" }, "price")).toEqual({ error: invalid, fieldErrors: { days: "Укажите срок" } });
    expect(clearedByEdit(invalid, { days: "Укажите срок" }, "days")).toEqual({ error: null, fieldErrors: {} });
  });

  it("у поля ошибки не было — менять нечего", () => {
    expect(clearedByEdit("x", { price: "x" }, "comment")).toBeNull();
    expect(clearedByEdit(null, {}, "price")).toBeNull();
    // Поле называется иначе, чем ошибка (clears): правка снимает все указанные ключи и общую ошибку с их текстом.
    expect(clearedByEdit("Выберите тип", { furnitureTypeId: "Выберите тип", form: "Проверьте шаг", style: "Стиль" }, ["furnitureType", "furnitureTypeId", "form"])).toEqual({
      error: null,
      fieldErrors: { style: "Стиль" },
    });
    expect(clearedByEdit(null, { style: "Стиль" }, ["furnitureType", "form"])).toBeNull();
  });
});

describe("ошибки у полей: первое поле с ошибкой", () => {
  it("первое по порядку формы: aria-invalid или имя из ответа", () => {
    const fields = [field("title"), field("", { "data-field": "price", "aria-invalid": "true" }), field("days", { "aria-invalid": "true" })];
    expect(firstInvalid(fields, {})?.id).toBe("/text");
    expect(firstInvalid([field("title"), field("role", {}, "radio"), field("days")], { days: "x", role: "y" })?.id).toBe("role/radio");
  });

  it("скрытое и отключённое поле пропускаются: в них нельзя поставить фокус", () => {
    const fields = [field("price", {}, "hidden"), field("locked", { "aria-invalid": "true" }, "text", true), field("", { "data-field": "price", "aria-invalid": "true" })];
    expect(firstInvalid(fields, { price: "x" })?.getAttribute("data-field")).toBe("price");
  });

  it("ошибок у полей формы нет — null", () => {
    expect(firstInvalid([field("title"), field("next", {}, "hidden")], { next: "x" })).toBeNull();
  });
});
