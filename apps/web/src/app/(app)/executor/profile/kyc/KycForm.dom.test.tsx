// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { masterCompany } from "@/i18n/ru/app/master-company";
import { mount, submit, type Mounted } from "@/kit/test-utils";

const uploads = vi.hoisted(() => ({ ids: { KYC_ID: [] as string[], KYC_REGISTRATION: [] as string[] } }));
const { submitKycAction } = vi.hoisted(() => ({ submitKycAction: vi.fn() }));
vi.mock("./actions", () => ({ submitKycAction }));
// Загрузка в хранилище — не предмет теста: файл сразу «загружен».
vi.mock("../../../_upload/usePhotoUploads", async () => {
  const { useState } = await import("react");
  return {
    usePhotoUploads: (purpose: "KYC_ID" | "KYC_REGISTRATION") => {
      const [fileIds, setFileIds] = useState(uploads.ids[purpose]);
      return { items: [], fileIds, blocked: null, add: (files: File[]) => setFileIds((was) => [...was, ...files.map((f) => f.name)]), remove: vi.fn(), retry: vi.fn() };
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { KycForm } from "./KycForm";

/** Ошибка раздела документов снимается, как только в раздел добавили файл (своя проверка и ответ сервера). */

const t = masterCompany.kyc.form;
let mounted: Mounted | null = null;
beforeEach(() => {
  uploads.ids = { KYC_ID: [], KYC_REGISTRATION: [] };
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const alerts = (c: HTMLElement) => [...c.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
const send = async (c: HTMLElement) => {
  submit(c.querySelector("form") as HTMLFormElement);
  await flush();
};

/** Добавить файл в раздел: 0 — удостоверение, 1 — второй документ (у каждого загрузчика своё поле файла). */
async function add(c: HTMLElement, section: 0 | 1) {
  const groups = [...c.querySelectorAll<HTMLElement>('form div[tabindex="-1"]')];
  const input = groups[section]?.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "doc.pdf", { type: "application/pdf" })] });
  act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await flush();
}

describe("KycForm", () => {
  it("пустые разделы: ошибка у каждого; добавленный файл снимает ошибку только своего раздела", async () => {
    mounted = mount(<KycForm device="mobile" />);
    const { container } = mounted;
    await send(container);
    expect(alerts(container)).toEqual([t.errors.needId, t.errors.needRegistration]);
    await add(container, 0);
    expect(alerts(container)).toEqual([t.errors.needRegistration]);
    await add(container, 1);
    expect(alerts(container)).toEqual([]);
    expect(submitKycAction).not.toHaveBeenCalled();
  });

  it("ответ сервера у раздела: добавленный файл снимает его и не оставляет тот же текст плашкой", async () => {
    uploads.ids = { KYC_ID: ["a"], KYC_REGISTRATION: ["b"] };
    submitKycAction.mockResolvedValue({ ok: false, code: "VALIDATION", error: t.errors.reupload, fieldErrors: { idFileIds: [t.errors.reupload] } });
    mounted = mount(<KycForm device="mobile" />);
    const { container } = mounted;
    await send(container);
    expect(alerts(container)).toEqual([t.errors.reupload]);
    await add(container, 0);
    expect(container.textContent).not.toContain(t.errors.reupload);
    // Следующий такой же ответ снова виден.
    await send(container);
    expect(alerts(container)).toEqual([t.errors.reupload]);
  });

  it("самозанятый: второй раздел и его ошибка — о документе о статусе", async () => {
    mounted = mount(<KycForm selfEmployed device="mobile" />);
    const { container } = mounted;
    expect(container.textContent).toContain(t.registrationSelfEmployed);
    await send(container);
    expect(alerts(container)).toEqual([t.errors.needId, t.errors.needRegistrationSelfEmployed]);
  });
});
