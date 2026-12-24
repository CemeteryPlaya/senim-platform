import { describe, expect, it } from "vitest";
import { needsPosition, type DisputePositions } from "./dispute-position";

const open: DisputePositions = { status: "OPEN", openedBy: "CLIENT", clientPosition: null, executorPosition: null };

describe("спор ждёт позиции смотрящего", () => {
  it.each([
    ["вторая сторона без позиции — ждёт", "EXECUTOR", open, true],
    ["открывший уже описал ситуацию — не ждёт", "CLIENT", open, false],
    ["спор открыл мастер — ждут покупателя", "CLIENT", { ...open, openedBy: "EXECUTOR" }, true],
    ["позиция отправлена", "EXECUTOR", { ...open, executorPosition: "Сделано по оферте" }, false],
    ["спор решён", "EXECUTOR", { ...open, status: "RESOLVED" }, false],
    ["оператор — не сторона", "OPERATOR", open, false],
  ] as const)("%s", (_, viewer, dispute, expected) => {
    expect(needsPosition(viewer, dispute)).toBe(expected);
  });
});
