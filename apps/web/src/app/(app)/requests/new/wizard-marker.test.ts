// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { forgetDraft, forgetRepeatKey, forgetRoomDescription, forgetStep, forgetWizardKey, memoryKey, repeatKey, setUnsaved, unsavedStep, wizardKey } from "./wizard-memory";

// Ввод первого шага до создания черновика хранится под меткой мастера из адреса (`?w=`): новая заявка — новая метка,
// и ввод брошенной заявки в неё не подставляется; перезагрузка с той же меткой — ввод на месте.

const PREFIX = "senim.request-wizard";

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/requests/new");
});

describe("ключ первого шага: один черновик на одну метку", () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it("тот же, пока метка та же («назад», перезагрузка); новая заявка — новый ключ", () => {
    window.history.replaceState(null, "", "/requests/new?w=new-one");
    const key = wizardKey();
    expect(key).toMatch(UUID);
    expect(wizardKey()).toBe(key);
    window.history.replaceState(null, "", "/requests/new?w=new-two");
    expect(wizardKey()).not.toBe(key);
  });

  it("испорченный ключ заменяется; забытый — новый", () => {
    window.history.replaceState(null, "", "/requests/new?w=new-one");
    sessionStorage.setItem(`${PREFIX}:new-one:key`, "не ключ");
    const key = wizardKey();
    expect(key).toMatch(UUID);
    forgetWizardKey();
    expect(wizardKey()).not.toBe(key);
  });

  it("отправка и удаление черновика стирают всё: его шаги, ввод и ключ первого шага; другой черновик остаётся", () => {
    window.history.replaceState(null, "", "/requests/new?w=new-one");
    const key = wizardKey();
    for (const name of ["d1:room", "new-one:start", "d2:room"]) sessionStorage.setItem(`${PREFIX}:${name}`, "{}");
    forgetDraft("d1");
    expect(Object.keys(sessionStorage)).toEqual([`${PREFIX}:d2:room`]);
    expect(wizardKey()).not.toBe(key);
  });

  it("помощник переписал описание: стирается только оно — файлы и отметка остаются", () => {
    sessionStorage.setItem(`${PREFIX}:d1:room`, JSON.stringify({ description: "старое", confirmed: true, files: [{ id: "f1" }] }));
    forgetRoomDescription("d1");
    expect(JSON.parse(sessionStorage.getItem(`${PREFIX}:d1:room`) ?? "null")).toEqual({ confirmed: true, files: [{ id: "f1" }] });
    expect(() => forgetRoomDescription("нет такого")).not.toThrow();
  });
});

describe("недописанный шаг черновика", () => {
  it("первый из шагов раньше открытого; до черновика метки нет", () => {
    setUnsaved("d1", "place", true);
    setUnsaved("d1", "room", true);
    expect(unsavedStep("d1", 4)).toBe("room");
    expect(unsavedStep("d1", 2)).toBeNull();
    expect(unsavedStep("d2", 4)).toBeNull();
    setUnsaved("d1", "room", false);
    expect(unsavedStep("d1", 4)).toBe("place");
    setUnsaved(null, "start", true);
    expect(unsavedStep(null, 4)).toBeNull();
    expect(Object.keys(sessionStorage)).toEqual([`${PREFIX}:d1:place:unsaved`]);
  });

  it("помощник переписал шаг, черновик отправлен или удалён — метки нет", () => {
    setUnsaved("d1", "start", true);
    forgetStep("d1", "start");
    expect(unsavedStep("d1", 4)).toBeNull();
    setUnsaved("d1", "room", true);
    forgetDraft("d1");
    expect(sessionStorage).toHaveLength(0);
  });
});

describe("ключ «Отправить заново»", () => {
  it("один на отменённую заявку во вкладке; забытый — новый", () => {
    const key = repeatKey("old1");
    expect(repeatKey("old1")).toBe(key);
    expect(repeatKey("old2")).not.toBe(key);
    forgetRepeatKey("old1");
    expect(repeatKey("old1")).not.toBe(key);
  });
});

describe("метка мастера заявки до черновика", () => {
  it("адрес без w — новая метка в адресе; ввод прошлой брошенной заявки забыт", () => {
    sessionStorage.setItem(`${PREFIX}:new-old1:start`, JSON.stringify({ furnitureType: "kitchen" }));
    sessionStorage.setItem(`${PREFIX}.session`, "new-old1");

    const key = memoryKey(null, "start");

    const w = new URL(window.location.href).searchParams.get("w");
    expect(w).toMatch(/^new-[a-z0-9]+$/);
    expect(w).not.toBe("new-old1");
    expect(key).toBe(`${PREFIX}:${w}:start`);
    expect(sessionStorage.getItem(`${PREFIX}:new-old1:start`)).toBeNull();
  });

  it("перезагрузка с той же w — тот же ключ, ввод на месте", () => {
    window.history.replaceState(null, "", "/requests/new?w=new-abc123");
    sessionStorage.setItem(`${PREFIX}:new-abc123:start`, JSON.stringify({ furnitureType: "kitchen" }));
    expect(memoryKey(null, "start")).toBe(`${PREFIX}:new-abc123:start`);
    expect(sessionStorage.getItem(`${PREFIX}:new-abc123:start`)).not.toBeNull();
  });

  it("черновик — ключ по черновику, метка не нужна; чужие черновики не трогаются", () => {
    sessionStorage.setItem(`${PREFIX}:d1:place`, "{}");
    expect(memoryKey("d1", "place")).toBe(`${PREFIX}:d1:place`);
    expect(new URL(window.location.href).searchParams.get("w")).toBeNull();
    expect(sessionStorage.getItem(`${PREFIX}:d1:place`)).toBe("{}");
  });
});
