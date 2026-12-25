// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { DecisionQueue, QueueCard } from "@/kit";
import { edit, mount, submit, type Mounted } from "@/kit/test-utils";
import type { ActionResult } from "@/platform/action";

type Operation = import("../money/_parts/operation").Operation;

const h = vi.hoisted(() => ({
  refresh: vi.fn(),
  review: vi.fn<(input: unknown) => Promise<ActionResult<void>>>(async () => ({ ok: true, data: undefined })),
  confirm: vi.fn<(input: unknown) => Promise<ActionResult<void>>>(async () => ({ ok: true, data: undefined })),
  register: vi.fn<(input: unknown) => Promise<ActionResult<void>>>(async () => ({ ok: true, data: undefined })),
  toast: vi.fn<(text: string) => void>(),
  verify: vi.fn<(input: { code: string }) => Promise<ActionResult<void>>>(async () => ({ ok: true, data: undefined })),
}));

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: h.refresh, push() {} }) }));
// Действия — server actions: в браузерном тесте подменяются; код из приложения здесь не спрашивается.
// Итог решения — тостом: место для тостов (`Toaster`) — в оболочке, здесь важно, что сказано.
vi.mock("@/kit", async (original) => ({ ...(await original<typeof import("@/kit")>()), toast: Object.assign(h.toast, { error: vi.fn() }) }));
vi.mock("../mfa/actions", () => ({ verifySecondFactorAction: h.verify }));
vi.mock("../executors/actions", () => ({ reviewRegistrationAction: h.register }));
vi.mock("../kyc/actions", () => ({ reviewKycAction: h.review }));
vi.mock("../money/actions", () => ({ confirmBankOperationAction: h.confirm, failBankOperationAction: vi.fn(), retryBankOperationAction: vi.fn() }));

const { KycDecision } = await import("../kyc/_parts/KycDecision");
const { ReviewForms, ReviewProvider } = await import("../executors/[id]/_parts/ReviewForms");
const { OperationDecision } = await import("../money/_parts/OperationDecision");
const { operationLine } = await import("../money/_parts/operation");
const { SCAN_MAX_BYTES } = await import("../money/_parts/ScanField");

const k = ru.app.operatorQueues.kyc;
const m = ru.app.operatorQueues.money;

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

function KycQueue({ ids }: { ids: string[] }) {
  return (
    <DecisionQueue count={ids.length} label={k.queueLabel} empty={k.empty}>
      {ids.map((id) => (
        <QueueCard key={id} title={`Мастер ${id}`}>
          <KycDecision device="desktop" userId={id} submittedAt="2026-11-16T07:00:00.123456Z" />
        </QueueCard>
      ))}
    </DecisionQueue>
  );
}

describe("очередь документов мастеров в браузере", () => {
  it("«Документы в порядке» — решение со временем подачи, итог тостом, обновление экрана; фокус — на соседнюю карточку", async () => {
    mounted = mount(<KycQueue ids={["a", "b", "c"]} />);
    const { container } = mounted;
    const forms = container.querySelectorAll("form");
    submit(forms[1] as HTMLFormElement);
    await settle();

    expect(h.review).toHaveBeenCalledWith({ userId: "b", submittedAt: "2026-11-16T07:00:00.123456Z", decision: "VERIFIED" });
    expect(h.toast.mock.calls).toEqual([[k.verified]]);
    expect(h.refresh).toHaveBeenCalledTimes(1);

    // Экран обновился: карточки «b» нет — фокус на заголовке карточки, вставшей на её место.
    act(() => mounted?.root.render(<KycQueue ids={["a", "c"]} />));
    expect(document.activeElement?.textContent).toBe("Мастер c");
  });

  it("отказ модуля (решение уже принято) — текст у формы, итога и обновления нет", async () => {
    h.review.mockResolvedValueOnce({ ok: false, code: "CONFLICT", error: "Документы уже проверены" });
    mounted = mount(<KycQueue ids={["a"]} />);
    const { container } = mounted;
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(container.textContent).toContain("Документы уже проверены");
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("решение по регистрации мастера", () => {
  const SUBMITTED = "2026-12-25T06:00:00.000Z";
  it("уровень заранее не выбран: без выбора форма уходит без уровня, с выбором — с ним", async () => {
    mounted = mount(
      <ReviewProvider profileId="p1" submittedAt={SUBMITTED}>
        <ReviewForms device="desktop" />
      </ReviewProvider>,
    );
    const { container } = mounted;
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(h.register).toHaveBeenLastCalledWith({ profileId: "p1", submittedAt: SUBMITTED, decision: "approve" });

    act(() => container.querySelector<HTMLInputElement>('input[value="PREMIUM"]')?.click());
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(h.register).toHaveBeenLastCalledWith({ profileId: "p1", submittedAt: SUBMITTED, decision: "approve", segment: "PREMIUM" });
  });
});

/** Выбор файла в скрытом поле `Uploader` (как выбор в системном окне). */
function pick(container: HTMLElement, file: File): void {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("подтверждение операции банка: скан в форме", () => {
  const operation = (type: Operation["type"]): Operation => ({
    id: "t1",
    type,
    amountTiyn: 9_400_000n,
    dealNumber: 41,
    clientName: "Асель Н.",
    executorName: "ИП «Арман»",
    account: m.payoutIban("•••• 0100"),
  });
  const card = (type: Operation["type"] = "HOLD", device: "mobile" | "desktop" = "desktop") => (
    <DecisionQueue count={1} label={m.queueLabel} empty={m.empty}>
      <QueueCard title="Оплата">
        <OperationDecision device={device} operation={operation(type)} today="2026-11-16" />
      </QueueCard>
    </DecisionQueue>
  );

  it("выбранный скан уходит в действие вместе с номером и датой", async () => {
    mounted = mount(card());
    const { container } = mounted;
    const scan = new File(["%PDF-1.4"], "pp-17.pdf", { type: "application/pdf" });
    pick(container, scan);
    expect(container.textContent).toContain("pp-17.pdf");
    (container.querySelector('input[name="bankDocNumber"]') as HTMLInputElement).value = "ПП-17";
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();

    const input = h.confirm.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input).toMatchObject({ transactionId: "t1", bankDocNumber: "ПП-17", bankDocDate: "2026-11-16" });
    expect(input.scan).toBe(scan);
    expect(h.toast.mock.calls).toEqual([[m.confirmed(operationLine(operation("HOLD")))]]);
  });

  it("код вводили давно: MFA_REQUIRED → поле кода → проверка кода → повтор с тем же сканом и без поля кода", async () => {
    h.confirm.mockResolvedValueOnce({ ok: false, code: "MFA_REQUIRED", error: ru.identity.mfa.stepUp });
    mounted = mount(card());
    const { container } = mounted;
    const scan = new File(["%PDF-1.4"], "pp-18.pdf", { type: "application/pdf" });
    pick(container, scan);
    (container.querySelector('input[name="bankDocNumber"]') as HTMLInputElement).value = "ПП-18";
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();

    const code = container.querySelector<HTMLInputElement>('input[name="mfaCode"]');
    expect(code).not.toBeNull();
    edit(code as HTMLInputElement, "123456", { data: "123456" });
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();

    expect(h.verify).toHaveBeenCalledWith({ code: "123456" });
    expect(h.confirm).toHaveBeenCalledTimes(2);
    const second = h.confirm.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(second.scan).toBe(scan);
    expect(second).not.toHaveProperty("mfaCode");
    expect(h.toast.mock.calls).toEqual([[m.confirmed(operationLine(operation("HOLD")))]]);
  });

  /** Окно подтверждения живёт в портале документа. */
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const press = (root: ParentNode, label: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent === label);
    if (!button) throw new Error(`Нет кнопки «${label}»`);
    act(() => button.click());
  };
  const fill = (container: HTMLElement, number: string) => {
    const scan = new File(["%PDF-1.4"], `${number}.pdf`, { type: "application/pdf" });
    pick(container, scan);
    (container.querySelector('input[name="bankDocNumber"]') as HTMLInputElement).value = number;
    return scan;
  };

  it("выплата мастеру: сначала окно с получателем, счётом и суммой; без подтверждения действие не вызвано", async () => {
    mounted = mount(card("SPLIT_MASTER"));
    const { container } = mounted;
    fill(container, "ПП-20");
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(h.confirm).not.toHaveBeenCalled();
    for (const part of ["ИП «Арман»", "•••• 0100", "№41"]) expect(dialog()?.textContent).toContain(part);

    press(dialog()!, m.confirm.SPLIT_MASTER);
    await settle();
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.toast.mock.calls).toEqual([[m.confirmed(operationLine(operation("SPLIT_MASTER")))]]);
  });

  it("выплата и код из приложения: окно одно, код — на карточке, повтор — с тем же сканом", async () => {
    h.confirm.mockResolvedValueOnce({ ok: false, code: "MFA_REQUIRED", error: ru.identity.mfa.stepUp });
    mounted = mount(card("REFUND"));
    const { container } = mounted;
    const scan = fill(container, "ПП-21");
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    press(dialog()!, m.confirm.REFUND);
    await settle();

    edit(container.querySelector<HTMLInputElement>('input[name="mfaCode"]') as HTMLInputElement, "123456", { data: "123456" });
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(h.confirm).toHaveBeenCalledTimes(2);
    expect((h.confirm.mock.calls[1]?.[0] as Record<string, unknown>).scan).toBe(scan);
  });

  it.each(["mobile", "desktop"] as const)("код попросили после окна (%s) — фокус в поле кода, а не на кнопке", async (device) => {
    h.confirm.mockResolvedValueOnce({ ok: false, code: "MFA_REQUIRED", error: ru.identity.mfa.stepUp });
    mounted = mount(card("SPLIT_MASTER", device));
    const { container } = mounted;
    fill(container, "ПП-22");
    // Окно открывают кнопкой: на неё оно и вернуло бы фокус.
    act(() => container.querySelector<HTMLButtonElement>('form button[type="submit"]')?.focus());
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();
    press(dialog()!, m.confirm.SPLIT_MASTER);
    await settle();
    // Окно закрывается с движением и только потом возвращает фокус; каждый шаг act отдаёт React накопленные обновления.
    for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 100))));
    expect(document.activeElement?.getAttribute("name")).toBe("mfaCode");
  });

  it("выплата без скана или номера — обычная отправка с ошибками у полей, окна нет", async () => {
    mounted = mount(card("SPLIT_MASTER"));
    submit(mounted.container.querySelector("form") as HTMLFormElement);
    await settle();
    expect(dialog()).toBeNull();
    expect(h.confirm).toHaveBeenCalledTimes(1);
  });

  it("ошибка сервера у скана: фокус на «Выбрать скан»; выбор другого файла (и перетаскиванием, без события input) её прячет", async () => {
    h.confirm.mockResolvedValueOnce({ ok: false, code: "VALIDATION", error: m.scanRequired, fieldErrors: { scan: [m.scanRequired] } });
    mounted = mount(card());
    const { container } = mounted;
    (container.querySelector('input[name="bankDocNumber"]') as HTMLInputElement).value = "ПП-19";
    submit(container.querySelector("form") as HTMLFormElement);
    await settle();

    expect(container.textContent).toContain(m.scanRequired);
    expect(document.activeElement?.getAttribute("data-field")).toBe("scan");
    expect(document.activeElement?.textContent).toContain(m.scanPick);

    pick(container, new File(["%PDF-1.4"], "pp-19.pdf", { type: "application/pdf" }));
    expect(container.textContent).not.toContain(m.scanRequired);
  });

  it("скан больше 4 МБ — ошибка у поля сразу, файл не берётся; не тот тип — тоже", () => {
    mounted = mount(card());
    const { container } = mounted;
    pick(container, new File([new Uint8Array(SCAN_MAX_BYTES + 1)], "big.pdf", { type: "application/pdf" }));
    expect(container.textContent).toContain(m.scanTooLarge);
    expect(container.textContent).not.toContain("big.pdf");
    pick(container, new File(["x"], "scan.gif", { type: "image/gif" }));
    expect(container.textContent).toContain(m.scanType);
  });
});
