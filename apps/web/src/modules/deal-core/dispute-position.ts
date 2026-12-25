type Party = "CLIENT" | "EXECUTOR";

export type DisputePositions = { status: "OPEN" | "RESOLVED"; openedBy: Party; clientPosition: string | null; executorPosition: string | null };

/**
 * По спору ждут позиции смотрящего: спор открыт, открыла его другая сторона, своей позиции ещё нет. Открывшего не просят:
 * он описал ситуацию, когда открывал. Одно правило для списка, Главной, карточки и экрана спора.
 */
export function needsPosition(viewer: Party | "OPERATOR", d: DisputePositions): boolean {
  if (d.status !== "OPEN" || viewer === "OPERATOR" || viewer === d.openedBy) return false;
  return (viewer === "CLIENT" ? d.clientPosition : d.executorPosition) === null;
}
