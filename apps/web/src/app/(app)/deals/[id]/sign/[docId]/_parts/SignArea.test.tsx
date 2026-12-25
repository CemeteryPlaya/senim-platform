// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { mount, type Mounted } from "@/kit/test-utils";

const h = vi.hoisted(() => ({
  start: vi.fn(),
  complete: vi.fn(),
  hand: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("../actions", () => ({ startSigningAction: h.start, completeSigningAction: h.complete, signByHandAction: h.hand }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ push: h.push, refresh: h.refresh }) }));
vi.mock("@/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: h.toast }));

import { SignArea, type SignAreaProps } from "./SignArea";

const t = ru.app.deal.sign;
const LINK = "https://m.egov.kz/mobileSign/?link=x";
const QR = "data:image/png;base64,AAAA";
const NOW = new Date("2026-12-21T10:00:00Z");
const TTL = 5 * 60_000;

const session = (over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { sessionId: "s1", method: "EGOV_QR", qrImage: QR, mobileLink: LINK, expiresAt: new Date(NOW.getTime() + TTL), expiresInMs: TTL, provider: "sigex", ...over },
});
const mock = { mobileLink: undefined, provider: "mock" };
const refusal = (code: string, error: string, fieldErrors?: Record<string, string[]>) => ({ ok: false, code, error, fieldErrors });
const PENDING = refusal("UNAVAILABLE", t.errors.pending);

let mounted: Mounted | null = null;
let visibility: DocumentVisibilityState = "visible";
/** Что и как прокрутили в поле зрения: док на телефоне закрывает низ окна, а `focus()` этого не видит. */
const scrolled: { text: string; options: unknown }[] = [];
const CENTER = { block: "center" };
const NEAREST = { block: "nearest" };
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  visibility = "visible";
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options) {
    scrolled.push({ text: this.textContent || (this.getAttribute("alt") ?? ""), options });
  };
  scrolled.length = 0;
  // Холст подписи следит за своим размером; в jsdom наблюдателя нет.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function screen(device: "mobile" | "desktop", over: Partial<SignAreaProps> = {}) {
  return (
    <SignArea
      dealId="d1"
      documentId="doc1"
      side="CLIENT"
      kind="CONTRACT"
      step={{ kind: "ecp", step: 2, total: 2, ecpAfterHand: false }}
      dealHref="/deals/d1"
      device={device}
      ecpMethods={["EGOV_QR"]}
      fullName="Сапарова Айгерим"
      consent={null}
      {...over}
    />
  );
}
function area(device: "mobile" | "desktop", over: Partial<SignAreaProps> = {}) {
  mounted = mount(screen(device, over));
}
/** Экран перечитан (`router.refresh`): те же компоненты, новые данные страницы. */
const reread = (over: Partial<SignAreaProps>) => act(() => (mounted as Mounted).root.render(screen("mobile", over)));

const root = () => (mounted as Mounted).container;
const text = () => root().textContent ?? "";
const button = (label: string) => [...root().querySelectorAll("button")].find((b) => b.textContent?.startsWith(label)) ?? null;
const appLink = () => [...root().querySelectorAll("a")].find((a) => a.textContent?.startsWith(t.ecp.openApp)) ?? null;
const qr = () => root().querySelector<HTMLImageElement>(`img[alt="${t.ecp.qrAlt}"]`);
const alert = () => root().querySelector('[role="alert"]')?.textContent ?? null;
/** Подпись единственного главного действия экрана. */
const primary = () => {
  const all = [...root().querySelectorAll("[data-primary-action]")];
  expect(all).toHaveLength(1);
  return all[0] as HTMLElement;
};
async function press(el: HTMLElement | null) {
  if (!el) throw new Error("нет кнопки");
  await act(async () => {
    // jsdom не умеет переходить по ссылкам: сам переход в тесте не нужен.
    el.addEventListener("click", (e) => el.tagName === "A" && e.preventDefault(), { once: true });
    el.click();
  });
}
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
function show(state: DocumentVisibilityState) {
  visibility = state;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}
async function begin(device: "mobile" | "desktop", over: Record<string, unknown> = {}) {
  h.start.mockResolvedValue(session(over));
  area(device);
  await press(button(t.ecp.start.CONTRACT));
}

describe("ЭЦП на телефоне: приложение eGov Mobile", () => {
  it("главное — ссылка «Открыть eGov Mobile»; «Я подписал» рядом; ссылка копируется, QR — для другого устройства", async () => {
    await begin("mobile");
    expect(primary()).toBe(appLink());
    expect(appLink()?.getAttribute("href")).toBe(LINK);
    // Новая вкладка: экран сделки с «Я подписал» остаётся открытым.
    expect(appLink()?.getAttribute("target")).toBe("_blank");
    expect(appLink()?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(appLink()?.className).toContain("min-h-control");
    expect(button(t.ecp.check)).not.toBeNull();
    expect(text()).toContain(t.ecp.appHint);
    expect(text()).toContain(t.ecp.appFallback);
    expect(root().querySelector(`button[aria-label="${t.ecp.copyLink}"]`)).not.toBeNull();
    expect(qr()?.getAttribute("src")).toBe(QR);
    expect(document.activeElement?.textContent).toBe(t.ecp.appHint);
  });

  it("вернулся из приложения — главным становится «Я подписал»; сам экран подпись не проверяет", async () => {
    await begin("mobile");
    show("hidden");
    show("visible");
    // Свернул браузер, не открывая приложение: главное прежнее.
    expect(primary()).toBe(appLink());
    await press(appLink());
    expect(primary()).toBe(appLink());
    show("hidden");
    show("visible");
    expect(primary()).toBe(button(t.ecp.check));
    expect(appLink()).not.toBeNull();
    expect(h.complete).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "intent://sign#Intent;end", "http://m.egov.kz/x", ""])("ссылка не https (%s) — не рисуется, остаётся QR для другого устройства", async (mobileLink) => {
    await begin("mobile", { mobileLink });
    expect(root().querySelector("a")).toBeNull();
    expect(root().querySelector(`button[aria-label="${t.ecp.copyLink}"]`)).toBeNull();
    expect(qr()).not.toBeNull();
    // Этим же телефоном свой экран не отсканировать.
    expect(text()).toContain(t.ecp.otherDeviceHint);
    expect(text()).not.toContain(t.ecp.qrHint);
    expect(primary()).toBe(button(t.ecp.check));
  });

  it("мок ссылки не отдаёт: QR и «Я подписал», как раньше", async () => {
    await begin("mobile", mock);
    expect(appLink()).toBeNull();
    expect(text()).toContain(t.ecp.qrHint);
    expect(primary()).toBe(button(t.ecp.check));
  });
});

describe("подсказка не остаётся под доком телефона", () => {
  it.each([
    ["новая подпись", {}, t.ecp.appHint],
    ["готовая подпись", { ready: true, qrImage: undefined, mobileLink: undefined }, t.ecp.readyHint],
  ])("%s: подсказка прокручена в середину окна, фокус на ней", async (_name, over, hint) => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await begin("mobile", over);
    expect(scrolled).toEqual([{ text: hint, options: CENTER }]);
    expect(document.activeElement?.textContent).toBe(hint);
    // Прокрутку делает один вызов: focus() сам её не трогает.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("«Начать заново» после отказа — новая подсказка снова в середине; повтор проверки экран не двигает к ней", async () => {
    await begin("mobile");
    h.complete.mockResolvedValueOnce(PENDING);
    await press(button(t.ecp.check));
    expect(scrolled.filter((s) => s.text === t.ecp.appHint)).toHaveLength(1);
    h.complete.mockResolvedValueOnce(refusal("VALIDATION", t.errors.canceled));
    await press(button(t.ecp.check));
    expect(scrolled.at(-1)).toEqual({ text: t.errors.canceled, options: NEAREST });
    h.start.mockResolvedValue(session({ sessionId: "s2" }));
    await press(button(t.ecp.restart));
    expect(scrolled.at(-1)).toEqual({ text: t.ecp.appHint, options: CENTER });
  });

  it("запасной путь стоит до дока, док — последний: в конце страницы он ничего не закрывает", async () => {
    await begin("mobile");
    const dock = root().querySelector("[data-action-dock]") as HTMLElement;
    expect(root().lastElementChild).toBe(dock);
    for (const words of [t.ecp.appFallback, t.ecp.copyLink]) {
      expect(text()).toContain(words);
      expect(dock.textContent).not.toContain(words);
    }
    expect(dock.contains(qr())).toBe(false);
  });

  it("срок подписи — основным размером и цветом текста: от него зависит подпись", async () => {
    await begin("mobile");
    const line = [...root().querySelectorAll("p")].find((p) => p.textContent?.startsWith(t.ecp.expiresAt("")));
    expect(line?.className.split(" ")).toEqual(expect.arrayContaining(["text-body", "text-ink"]));
  });
});

describe("QR над подсказкой: код виден целиком, под шапку не уходит", () => {
  afterEach(() => {
    document.querySelector("[data-top-bar]")?.remove();
    document.documentElement.removeAttribute("style");
  });

  it.each([
    ["компьютер: сначала «Я подписал»", "desktop", {}, t.ecp.qrHint, [{ text: t.ecp.check, options: NEAREST }]],
    // Док телефона прилип к низу и виден всегда: его не прокручивают.
    ["телефон без ссылки", "mobile", { mobileLink: undefined }, t.ecp.otherDeviceHint, []],
  ] as const)("%s, затем подсказка, последним QR — только если не видны; фокус на подсказке", async (_name, device, over, hint, before) => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await begin(device, over);
    // `nearest` видимое не двигает; QR последним: не хватает места — виден он.
    expect(scrolled).toEqual([
      ...before,
      { text: hint, options: NEAREST },
      { text: t.ecp.qrAlt, options: NEAREST },
    ]);
    expect(document.activeElement?.textContent).toBe(hint);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
    // Запас прокрутки: QR — под шапкой, подсказка — над доком телефона.
    expect(qr()?.className.split(" ")).toContain("below-top-bar");
    expect((document.activeElement as HTMLElement).className.split(" ")).toContain("mobile:above-dock");
  });

  it("QR под подсказкой или его нет — запас не ставится: он сместил бы центр", async () => {
    await begin("mobile");
    expect(qr()?.className).not.toContain("below-top-bar");
    expect((document.activeElement as HTMLElement).className).not.toContain("above-dock");
  });

  it("готовая подпись на компьютере: QR нет, подсказка в середине", async () => {
    await begin("desktop", { ready: true, qrImage: undefined, mobileLink: undefined });
    expect(scrolled).toEqual([{ text: t.ecp.readyHint, options: CENTER }]);
  });

  it.each([
    ["две строки", 96, "44px"],
    ["одна строка", 52, "0px"],
  ])("шапка в %s: QR получает то, чего не учёл scroll-padding корня", async (_name, height, extra) => {
    const bar = document.createElement("header");
    bar.setAttribute("data-top-bar", "");
    bar.getBoundingClientRect = () => ({ height }) as DOMRect;
    document.body.append(bar);
    document.documentElement.style.setProperty("scroll-padding-top", "52px");
    await begin("desktop");
    expect(qr()?.style.getPropertyValue("--top-bar-extra")).toBe(extra);
  });
});

describe("текст отказа виден, QR под шапку не уходит", () => {
  const rect = Element.prototype.getBoundingClientRect;
  afterEach(() => {
    Element.prototype.getBoundingClientRect = rect;
    document.querySelector("[data-top-bar]")?.remove();
    document.documentElement.removeAttribute("style");
  });
  /** Высоты прилипших краёв: шапка компьютера в две строки и док в две кнопки. */
  function edges() {
    document.body.append(Object.assign(document.createElement("header"), { id: "bar" }));
    document.getElementById("bar")?.setAttribute("data-top-bar", "");
    document.documentElement.style.setProperty("scroll-padding-top", "52px");
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.hasAttribute("data-top-bar")) return { height: 96 } as DOMRect;
      if (this.hasAttribute("data-action-dock")) return { height: 104 } as DOMRect;
      return rect.call(this);
    };
  }

  it.each(["mobile", "desktop"] as const)("%s: подпись ещё не пришла — экран сдвинут, только если текст не виден; запас — шапка и настоящий док", async (device) => {
    edges();
    await begin(device);
    h.complete.mockResolvedValueOnce(PENDING);
    await press(button(t.ecp.check));
    expect(alert()).toBe(t.errors.pending);
    // Компьютер: «Я подписал» в потоке под текстом отказа — сначала он, иначе текст просит «нажмите ещё раз», а кнопки не видно.
    // Телефон: док прилип к низу и виден всегда.
    const before = device === "desktop" ? [{ text: t.ecp.check, options: NEAREST }] : [];
    expect(scrolled.slice(-1 - before.length)).toEqual([...before, { text: t.errors.pending, options: NEAREST }]);
    const box = root().querySelector('[role="alert"]')?.closest<HTMLElement>(".below-top-bar");
    expect(box?.className.split(" ")).toContain("mobile:above-dock");
    expect(box?.style.getPropertyValue("--top-bar-extra")).toBe("44px");
    // Со ссылкой в приложение в доке телефона две кнопки: запас на одну оставил бы текст под доком.
    expect(box?.style.getPropertyValue("--underlay-dock")).toBe("calc(104px + var(--spacing-stack-tight))");
  });
});

describe("ЭЦП на компьютере", () => {
  it("SIGEX: выбора способа нет, строка говорит о QR; после начала — QR, без ссылки в приложение", async () => {
    area("desktop");
    expect(root().querySelector('input[type="radio"]')).toBeNull();
    expect(text()).toContain(t.ecp.computerMethod);
    expect(text()).not.toContain(t.ecp.phoneMethod);
    h.start.mockResolvedValue(session());
    await press(button(t.ecp.start.CONTRACT));
    expect(qr()).not.toBeNull();
    expect(appLink()).toBeNull();
    expect(text()).toContain(t.ecp.qrHint);
    expect(primary()).toBe(button(t.ecp.check));
  });

  it("мок: два способа на выбор, после начала — «Выбрать другой способ»", async () => {
    h.start.mockResolvedValue(session(mock));
    area("desktop", { ecpMethods: ["EGOV_QR", "NCALAYER"] });
    expect(root().querySelectorAll('input[type="radio"]')).toHaveLength(2);
    await press(button(t.ecp.start.CONTRACT));
    await press(button(t.ecp.other));
    expect(root().querySelectorAll('input[type="radio"]')).toHaveLength(2);
  });

  it.each(["из ожидания", "после отказа"])("«Выбрать другой способ» %s — фокус на выбранном способе", async (from) => {
    h.start.mockResolvedValue(session({ ...mock, method: "NCALAYER", qrImage: undefined }));
    area("desktop", { ecpMethods: ["EGOV_QR", "NCALAYER"] });
    await press(root().querySelector<HTMLElement>('input[value="NCALAYER"]'));
    await press(button(t.ecp.start.CONTRACT));
    if (from === "после отказа") {
      h.complete.mockResolvedValue(refusal("VALIDATION", t.errors.rejected));
      await press(button(t.ecp.check));
    }
    button(t.ecp.other)?.focus();
    await press(button(t.ecp.other));
    expect(document.activeElement).toBe(root().querySelector('input[value="NCALAYER"]'));
  });
});

describe("подпись уже поставлена в eGov Mobile (ready)", () => {
  it.each(["mobile", "desktop"] as const)("%s: без QR и ссылки, сразу «Я подписал»", async (device) => {
    await begin(device, { ready: true, qrImage: undefined, mobileLink: undefined });
    expect(qr()).toBeNull();
    expect(appLink()).toBeNull();
    expect(text()).toContain(t.ecp.readyHint);
    // Подписывать больше нечего — срока «Подписать нужно до…» нет.
    expect(text()).not.toContain(t.ecp.expiresAt(""));
    expect(primary()).toBe(button(t.ecp.check));
    h.complete.mockResolvedValue({ ok: true, data: { fullySigned: false } });
    await press(button(t.ecp.check));
    expect(h.complete).toHaveBeenCalledWith({ dealId: "d1", documentId: "doc1", sessionId: "s1" });
    expect(h.push).toHaveBeenCalledWith("/deals/d1");
  });
});

describe("начало подписи", () => {
  it("двойное нажатие — один запрос; кнопка занята; долгий ответ — строка, чего ждём", async () => {
    let answer: (v: unknown) => void = () => {};
    h.start.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    area("mobile");
    const start = button(t.ecp.start.CONTRACT) as HTMLButtonElement;
    await act(async () => {
      start.click();
      start.click();
    });
    await press(start);
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(start.getAttribute("aria-busy")).toBe("true");
    // Область объявления есть до текста и не скрыта: иначе программа чтения его не объявит.
    const status = root().querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent).toBe("");
    expect(status.className).not.toMatch(/hidden/);
    // Быстрый ответ (мок) строку не показывает.
    expect(text()).not.toContain(t.ecp.preparing);
    await wait(2_000);
    expect(root().querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toBe(t.ecp.preparing);
    await act(async () => answer(session()));
    expect(text()).not.toContain(t.ecp.preparing);
    expect(primary()).toBe(appLink());
  });

  it("отказ начала — текст объявлен, «Подписать» снова доступна", async () => {
    h.start.mockResolvedValue(refusal("UNAVAILABLE", t.errors.sigexPreparing));
    area("mobile");
    await press(button(t.ecp.start.CONTRACT));
    expect(alert()).toBe(t.errors.sigexPreparing);
    expect(primary()).toBe(button(t.ecp.start.CONTRACT));
    expect(primary().getAttribute("aria-busy")).toBeNull();
  });

  it("SIGEX отклонил запрос: один текст годится и к «Подписать», и к «Начать заново»", async () => {
    // Начинать заново при отказе начала нечего: кнопка называется «Подписать оферту».
    expect(t.errors.sigexRejected).not.toMatch(/заново/i);
    h.start.mockResolvedValueOnce(refusal("UNAVAILABLE", t.errors.sigexRejected));
    area("mobile");
    await press(button(t.ecp.start.CONTRACT));
    expect(alert()).toBe(t.errors.sigexRejected);
    expect(primary()).toBe(button(t.ecp.start.CONTRACT));
    h.start.mockResolvedValueOnce(session());
    await press(button(t.ecp.start.CONTRACT));
    h.complete.mockResolvedValue(refusal("VALIDATION", t.errors.sigexRejected));
    await press(button(t.ecp.check));
    expect(primary()).toBe(button(t.ecp.restart));
  });
});

describe("проверка подписи", () => {
  it("подпись ещё не пришла — QR и ссылка на месте, «Я подписал» можно нажать снова, фокус остаётся на ней", async () => {
    await begin("mobile");
    h.complete.mockResolvedValue(PENDING);
    const check = button(t.ecp.check) as HTMLButtonElement;
    check.focus();
    await press(check);
    expect(alert()).toBe(t.errors.pending);
    expect(qr()).not.toBeNull();
    expect(appLink()).not.toBeNull();
    expect(document.activeElement).toBe(button(t.ecp.check));
    await press(button(t.ecp.check));
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.start).toHaveBeenCalledTimes(1);
  });

  it("SIGEX недоступен или обрыв сети — попытка та же, QR остаётся", async () => {
    await begin("desktop");
    h.complete.mockResolvedValueOnce(refusal("UNAVAILABLE", t.errors.sigexUnavailable));
    await press(button(t.ecp.check));
    expect(alert()).toBe(t.errors.sigexUnavailable);
    expect(qr()).not.toBeNull();
    h.complete.mockRejectedValueOnce(new Error("502"));
    await press(button(t.ecp.check));
    expect(alert()).toBe(ru.app.kit.network.failed);
    expect(primary()).toBe(button(t.ecp.check));
  });

  it.each([
    ["отменено в приложении", "VALIDATION", t.errors.canceled],
    ["срок истёк", "VALIDATION", t.errors.expired],
    ["попытка устарела", "VALIDATION", t.errors.sessionStale],
    ["чужая подпись", "VALIDATION", t.errors.otherSigner],
    ["сертификат недействителен", "VALIDATION", t.errors.certInvalid],
    ["нет метки времени", "VALIDATION", t.errors.noTimestamp],
    ["ключ организации", "VALIDATION", t.errors.organizationCert],
  ])("%s — старого QR нет, текст отказа и одна главная «Начать заново» с новым кодом", async (_name, code, error) => {
    await begin("mobile");
    h.complete.mockResolvedValue(refusal(code, error));
    await press(button(t.ecp.check));
    expect(alert()).toBe(error);
    expect(qr()).toBeNull();
    expect(appLink()).toBeNull();
    expect(primary()).toBe(button(t.ecp.restart));
    expect(button(t.ecp.check)).toBeNull();

    h.start.mockResolvedValue(session({ sessionId: "s2", qrImage: `${QR}BB` }));
    const again = button(t.ecp.restart) as HTMLButtonElement;
    await act(async () => {
      again.click();
      again.click();
    });
    expect(h.start).toHaveBeenCalledTimes(2);
    expect(alert()).toBeNull();
    expect(qr()?.getAttribute("src")).toBe(`${QR}BB`);
    expect(primary()).toBe(appLink());
  });
});

describe("отказ у отметки согласия на «Я подписал»", () => {
  it("тоже закрывает попытку: старого QR нет, главное — «Начать заново»", async () => {
    await begin("mobile");
    const missing = ru.app.masterSteps.sign.consent.missing;
    h.complete.mockResolvedValue(refusal("VALIDATION", missing, { agreed: [missing] }));
    await press(button(t.ecp.check));
    expect(alert()).toBe(missing);
    expect(qr()).toBeNull();
    expect(primary()).toBe(button(t.ecp.restart));
  });
});

describe("нужно согласие для банка, а отметки на экране нет (страница не прочитала согласие)", () => {
  const tc = ru.app.masterSteps.sign.consent;
  const CONSENT = { document: ru.consent.documents.BANK_TRANSFER };
  const MISSING = refusal("VALIDATION", tc.missing, { agreed: [tc.missing] });
  const HAND = { kind: "hand", step: 1, total: 2, ecpAfterHand: true } as const;
  const box = () => root().querySelector<HTMLInputElement>('input[name="agreed"]');
  const times = (needle: string) => text().split(needle).length - 1;

  it("ЭЦП: текст виден, экран перечитан один раз; отметка пришла — её ставят и начинают без перезагрузки", async () => {
    h.start.mockResolvedValueOnce(MISSING);
    area("mobile", { side: "EXECUTOR" });
    await press(button(t.ecp.start.CONTRACT));
    expect(alert()).toBe(tc.missing);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    reread({ side: "EXECUTOR", consent: CONSENT });
    // Текст переехал к отметке: второй раз у кнопки он не стоит.
    expect(times(tc.missing)).toBe(1);
    expect(box()?.getAttribute("aria-invalid")).toBe("true");
    await press(box());
    expect(text()).not.toContain(tc.missing);
    h.start.mockResolvedValueOnce(session());
    await press(button(t.ecp.start.CONTRACT));
    expect(h.start).toHaveBeenLastCalledWith({ dealId: "d1", documentId: "doc1", method: "EGOV_QR", agreed: "on", version: CONSENT.document.version });
    expect(primary()).toBe(appLink());
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("согласие снова не прочиталось — повтор опять показывает текст и перечитывает экран", async () => {
    h.start.mockResolvedValue(MISSING);
    area("mobile", { side: "EXECUTOR" });
    await press(button(t.ecp.start.CONTRACT));
    await press(button(t.ecp.start.CONTRACT));
    expect(alert()).toBe(tc.missing);
    expect(h.refresh).toHaveBeenCalledTimes(2);
  });

  it("согласие перестало действовать во время подписи: «Начать заново» ведёт к отметке, а не в тупик", async () => {
    h.start.mockResolvedValueOnce(session());
    area("mobile", { side: "EXECUTOR" });
    await press(button(t.ecp.start.CONTRACT));
    h.complete.mockResolvedValue(MISSING);
    await press(button(t.ecp.check));
    expect(alert()).toBe(tc.missing);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    reread({ side: "EXECUTOR", consent: CONSENT });
    expect(times(tc.missing)).toBe(1);
    expect(box()?.getAttribute("aria-invalid")).toBe("true");
    await press(box());
    // Отметка стоит — просьбы её поставить на экране больше нет.
    expect(text()).not.toContain(tc.missing);
    h.start.mockResolvedValueOnce(session({ sessionId: "s2" }));
    await press(button(t.ecp.restart));
    expect(h.start).toHaveBeenLastCalledWith(expect.objectContaining({ agreed: "on" }));
    expect(primary()).toBe(appLink());
  });

  it("подпись от руки: текст виден, экран перечитан один раз; после отметки подпись уходит", async () => {
    h.hand.mockResolvedValueOnce(MISSING);
    area("mobile", { side: "EXECUTOR", step: HAND });
    await press(button(ru.app.kit.signature.typeName));
    await press(button(t.hand.submit.CONTRACT));
    expect(alert()).toBe(tc.missing);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    reread({ side: "EXECUTOR", step: HAND, consent: CONSENT });
    expect(times(tc.missing)).toBe(1);
    await press(box());
    h.hand.mockResolvedValueOnce({ ok: true, data: { fullySigned: false } });
    await press(button(t.hand.submit.CONTRACT));
    expect(h.hand).toHaveBeenLastCalledWith({ dealId: "d1", documentId: "doc1", typedName: "Сапарова Айгерим", agreed: "on", version: CONSENT.document.version });
  });

  it("введено не то ФИО, что в документе — просьба проверить, кнопка доступна; исправлено — просьбы нет", async () => {
    area("mobile", { step: HAND });
    await press(button(ru.app.kit.signature.typeName));
    expect(text()).not.toContain(t.hand.otherName("Сапарова Айгерим"));
    const field = root().querySelector("input") as HTMLInputElement;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("Сапарова Айгери");
    expect(text()).toContain(t.hand.otherName("Сапарова Айгерим"));
    expect(button(t.hand.submit.CONTRACT)?.disabled).toBe(false);
    type("сапарова  айгерим");
    expect(text()).not.toContain(t.hand.otherName("Сапарова Айгерим"));
  });

  it("отказ на «Я подписал», отметка на экране есть — экран прокручен к ней, фокус на ней: текст выше кнопки не теряется", async () => {
    h.start.mockResolvedValueOnce(session());
    area("mobile", { side: "EXECUTOR", consent: CONSENT });
    await press(box());
    await press(button(t.ecp.start.CONTRACT));
    h.complete.mockResolvedValue(MISSING);
    await press(button(t.ecp.check));
    expect(times(tc.missing)).toBe(1);
    expect(document.activeElement).toBe(box());
    expect(scrolled.at(-1)?.text).toContain(tc.missing);
    expect(scrolled.at(-1)?.options).toEqual(CENTER);
    expect(primary()).toBe(button(t.ecp.restart));
  });

  it("отметка на экране есть — отказ стоит у неё, экран не перечитывается", async () => {
    h.start.mockResolvedValueOnce(MISSING);
    area("mobile", { side: "EXECUTOR", consent: CONSENT });
    await press(box());
    await press(button(t.ecp.start.CONTRACT));
    expect(times(tc.missing)).toBe(1);
    expect(box()?.getAttribute("aria-invalid")).toBe("true");
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("готовая подпись (ready): то же правило", () => {
  const READY = { ready: true, qrImage: undefined, mobileLink: undefined };

  it("отказ — «Начать заново» и новая сессия с QR", async () => {
    await begin("mobile", READY);
    h.complete.mockResolvedValue(refusal("VALIDATION", t.errors.sessionStale));
    await press(button(t.ecp.check));
    expect(alert()).toBe(t.errors.sessionStale);
    expect(text()).not.toContain(t.ecp.readyHint);
    expect(primary()).toBe(button(t.ecp.restart));
    h.start.mockResolvedValue(session({ sessionId: "s2" }));
    await press(button(t.ecp.restart));
    expect(primary()).toBe(appLink());
    await press(button(t.ecp.check));
    expect(h.complete).toHaveBeenLastCalledWith({ dealId: "d1", documentId: "doc1", sessionId: "s2" });
  });

  it("SIGEX недоступен — сессия прежняя, «Я подписал» можно нажать снова", async () => {
    await begin("mobile", READY);
    h.complete.mockResolvedValue(refusal("UNAVAILABLE", t.errors.sigexUnavailable));
    await press(button(t.ecp.check));
    expect(text()).toContain(t.ecp.readyHint);
    await press(button(t.ecp.check));
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.start).toHaveBeenCalledTimes(1);
  });
});

describe("срок кода вышел, пока экран открыт", () => {
  it("QR убран, отказ объявлен, главное — «Начать заново», фокус на ней", async () => {
    await begin("mobile");
    await wait(TTL - 1_000);
    expect(qr()).not.toBeNull();
    await wait(1_000);
    expect(alert()).toBe(t.errors.expired);
    expect(qr()).toBeNull();
    expect(primary()).toBe(button(t.ecp.restart));
    expect(document.activeElement).toBe(button(t.ecp.restart));
  });

  it.each([
    ["спешат", 60 * 60_000],
    ["отстают", -60 * 60_000],
  ])("часы телефона %s на час — срок тот же: QR на месте, пока он не вышел на самом деле", async (_name, skew) => {
    vi.setSystemTime(NOW.getTime() + skew);
    await begin("desktop");
    await wait(TTL - 1_000);
    show("hidden");
    show("visible");
    expect(qr()).not.toBeNull();
    expect(primary()).toBe(button(t.ecp.check));
    await wait(1_000);
    expect(alert()).toBe(t.errors.expired);
    // Новая попытка — новый полный срок, а не то же «Время вышло».
    await press(button(t.ecp.restart));
    await wait(TTL - 1_000);
    expect(qr()).not.toBeNull();
    expect(primary()).toBe(button(t.ecp.check));
  });

  it("телефон придержал таймеры, пока человек был в приложении: срок сверяется при возврате", async () => {
    await begin("mobile");
    show("hidden");
    vi.setSystemTime(NOW.getTime() + TTL + 1);
    show("visible");
    expect(alert()).toBe(t.errors.expired);
    expect(primary()).toBe(button(t.ecp.restart));
  });

  it("проверка уже идёт — ответ даёт сервер, а не часы телефона", async () => {
    await begin("desktop");
    let answer: (v: unknown) => void = () => {};
    h.complete.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await wait(TTL - 1_000);
    await press(button(t.ecp.check));
    await wait(2_000);
    expect(alert()).toBeNull();
    await act(async () => answer({ ok: true, data: { fullySigned: false } }));
    expect(h.push).toHaveBeenCalledWith("/deals/d1");
  });
});
