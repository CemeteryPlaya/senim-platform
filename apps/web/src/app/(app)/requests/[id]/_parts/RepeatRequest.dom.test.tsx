// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const { repeat } = vi.hoisted(() => ({ repeat: vi.fn() }));
vi.mock("../actions", () => ({ repeatRequestAction: repeat }));

import { RepeatRequest } from "./RepeatRequest";

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  sessionStorage.clear();
  repeat.mockReset();
});

/** Карточку открыли и нажали «Отправить заново с изменениями». */
const press = async () => {
  mounted?.unmount();
  mounted = mount(<RepeatRequest requestId="old1" />);
  await act(async () => submit(document.querySelector("form")!));
};
const keys = () => repeat.mock.calls.map(([input]) => input.clientKey);
const conflict = { ok: false, code: "CONFLICT", error: "Нельзя" };

describe("«Отправить заново с изменениями»", () => {
  it("вернулся на карточку и нажал снова — тот же ключ: второго черновика нет", async () => {
    repeat.mockResolvedValue({ ok: true, data: undefined });
    await press();
    await press();
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("черновик прежнего ключа удалён или отправлен — сразу повтор с новым ключом, он и запоминается", async () => {
    repeat.mockResolvedValueOnce({ ok: true, data: undefined }).mockResolvedValueOnce(conflict).mockResolvedValue({ ok: true, data: undefined });
    await press();
    await press();
    expect(repeat).toHaveBeenCalledTimes(3);
    expect(keys()[2]).not.toBe(keys()[1]);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await press();
    expect(keys()[3]).toBe(keys()[2]);
  });

  it("отказ и с новым ключом — текст на экране, без новых попыток", async () => {
    repeat.mockResolvedValue(conflict);
    await press();
    expect(repeat).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Нельзя");
  });
});
