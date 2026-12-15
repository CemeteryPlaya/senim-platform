import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { directiveOf, importsOf, resolveImport, stripComments, walkClientGraph } from "./client-graph.test-utils";

/**
 * Сторож словаря в браузере (спека скорости, §3.3). Клиентский код — всё, что достижимо от файла с «use client», —
 * берёт тексты из листовых модулей (`@/i18n/ru/<зона>`, `@/i18n/ru/app/<экран>`), а не из корня `ru`
 * и не из `@/i18n/ru/app`: корень тянет в браузер весь словарь (около 700 КБ) на каждой странице.
 * Серверный код (страницы, «use server», модули, которых клиент не импортирует) импортирует `ru` как раньше.
 */
const SRC = path.join(process.cwd(), "src");
const FORBIDDEN = [path.join(SRC, "i18n", "ru.ts"), path.join(SRC, "i18n", "ru", "app", "index.ts")];

/**
 * Файлы, которые ещё сами импортируют корень словаря и достижимы из клиента (пути от `src/`).
 * Список только сокращается: перевод файла на листовой модуль убирает его отсюда. Лишняя запись — ошибка теста.
 */
const KNOWN_VIOLATORS: readonly string[] = [
  "app/(app)/_parts/IdentityFields.tsx",
  "app/(app)/_parts/buyer-identity.ts",
  "app/(app)/_shell/AvatarMenu.tsx",
  "app/(app)/_shell/LeaveGuard.tsx",
  "app/(app)/_shell/LogoutButton.tsx",
  "app/(app)/_shell/LogoutEverywhere.tsx",
  "app/(app)/_shell/NetworkStatus.tsx",
  "app/(app)/_shell/NotificationsLink.tsx",
  "app/(app)/_shell/OnboardingHeader.tsx",
  "app/(app)/_shell/OperatorNav.tsx",
  "app/(app)/_shell/TabBar.tsx",
  "app/(app)/_shell/TopNav.tsx",
  "app/(app)/_shell/nav.ts",
  "app/(app)/_upload/usePhotoUploads.ts",
  "app/(app)/admin/_parts/values.ts",
  "app/(app)/admin/data/[model]/[id]/RecordForm.tsx",
  "app/(app)/chats/[offerId]/ChatRoom.tsx",
  "app/(app)/chats/_parts/ClientPhone.tsx",
  "app/(app)/consent/ConsentForm.tsx",
  "app/(app)/deals/[id]/_parts/BankConsentText.tsx",
  "app/(app)/deals/[id]/_parts/DealActions.tsx",
  "app/(app)/deals/[id]/address/_parts/AddressForm.tsx",
  "app/(app)/deals/[id]/address/_parts/PointField.tsx",
  "app/(app)/deals/[id]/address/_parts/locate.ts",
  "app/(app)/deals/[id]/dispute/dispute-view.ts",
  "app/(app)/deals/[id]/money/ShareButton.tsx",
  "app/(app)/deals/[id]/pay/_parts/PayForm.tsx",
  "app/(app)/deals/[id]/pay/_parts/pay-view.ts",
  "app/(app)/deals/[id]/progress/ProgressForm.tsx",
  "app/(app)/deals/[id]/ready/ReadyForm.tsx",
  "app/(app)/deals/[id]/ready/_parts/ready-view.ts",
  "app/(app)/deals/[id]/review/ReviewForm.tsx",
  "app/(app)/deals/[id]/showcase/_parts/ShowcaseFields.tsx",
  "app/(app)/deals/[id]/showcase/_parts/ShowcaseForm.tsx",
  "app/(app)/deals/[id]/sign/[docId]/_parts/ConsentStep.tsx",
  "app/(app)/deals/[id]/sign/[docId]/_parts/SignArea.tsx",
  "app/(app)/deals/[id]/sign/[docId]/_parts/sign-view.ts",
  "app/(app)/deals/[id]/start/StartButton.tsx",
  "app/(app)/email/EmailFlow.tsx",
  "app/(app)/error.tsx",
  "app/(app)/executor/portfolio/_parts/FromDealForm.tsx",
  "app/(app)/executor/portfolio/_parts/WorkActions.tsx",
  "app/(app)/executor/portfolio/_parts/WorkForm.tsx",
  "app/(app)/executor/portfolio/_parts/work-schema.ts",
  "app/(app)/executor/portfolio/_parts/work-view.ts",
  "app/(app)/executor/portfolio/best/_parts/BestForm.tsx",
  "app/(app)/executor/profile/CompanyForm.tsx",
  "app/(app)/executor/profile/_parts/company-schema.ts",
  "app/(app)/executor/profile/kyc/KycForm.tsx",
  "app/(app)/executor/profile/kyc/kyc-view.ts",
  "app/(app)/executor/profile/payout/PayoutForm.tsx",
  "app/(app)/executor/profile/payout/payout-view.ts",
  "app/(app)/executor/requests/[id]/_parts/MasterMoney.tsx",
  "app/(app)/executor/requests/[id]/_parts/MasterOfferActions.tsx",
  "app/(app)/executor/requests/[id]/_parts/OfferForm.tsx",
  "app/(app)/executor/requests/[id]/_parts/PreContractSteps.tsx",
  "app/(app)/executor/requests/[id]/_parts/live-money.ts",
  "app/(app)/executor/requests/[id]/_parts/schema.ts",
  "app/(app)/executors/[publicNumber]/_parts/InviteControl.tsx",
  "app/(app)/inspiration/[id]/FeatureToggle.tsx",
  "app/(app)/login/LoginFlow.tsx",
  "app/(app)/measurer/[id]/_parts/VisitForm.tsx",
  "app/(app)/notifications/PushPanel.tsx",
  "app/(app)/operator/_parts/SecondFactorField.tsx",
  "app/(app)/operator/consents/_parts/RevocationDecision.tsx",
  "app/(app)/operator/deals/[id]/ReceiptForm.tsx",
  "app/(app)/operator/disputes/[id]/ResolveForm.tsx",
  "app/(app)/operator/executors/[id]/_parts/ReviewForms.tsx",
  "app/(app)/operator/executors/[id]/_parts/SegmentForm.tsx",
  "app/(app)/operator/executors/new/AddExecutorForm.tsx",
  "app/(app)/operator/furniture-types/TypeForms.tsx",
  "app/(app)/operator/kyc/_parts/KycDecision.tsx",
  "app/(app)/operator/materials/MaterialForms.tsx",
  "app/(app)/operator/mfa/MfaForm.tsx",
  "app/(app)/operator/money/_parts/OperationDecision.tsx",
  "app/(app)/operator/money/_parts/ScanField.tsx",
  "app/(app)/operator/requests/[number]/FileVisibilityForm.tsx",
  "app/(app)/operator/requests/_parts/PreContractForms.tsx",
  "app/(app)/operator/settings/SettingsForms.tsx",
  "app/(app)/profile/contacts/ContactsForm.tsx",
  "app/(app)/profile/contacts/EmailToast.tsx",
  "app/(app)/profile/data/ConsentActions.tsx",
  "app/(app)/register/executor/RegisterSteps.tsx",
  "app/(app)/register/executor/RegisterWizard.tsx",
  "app/(app)/register/executor/_parts/schema.ts",
  "app/(app)/register/executor/_parts/steps.ts",
  "app/(app)/requests/[id]/_parts/PreSteps.tsx",
  "app/(app)/requests/[id]/_parts/RequestActions.tsx",
  "app/(app)/requests/[id]/offers/[offerId]/_parts/OfferActions.tsx",
  "app/(app)/requests/new/WizardFrame.tsx",
  "app/(app)/requests/new/WizardPlace.tsx",
  "app/(app)/requests/new/WizardRoom.tsx",
  "app/(app)/requests/new/WizardSegment.tsx",
  "app/(app)/requests/new/WizardSend.tsx",
  "app/(app)/requests/new/WizardStart.tsx",
  "app/(app)/requests/new/_ai/DescribeAssistant.tsx",
  "app/(app)/requests/new/_ai/SegmentHint.tsx",
  "app/(app)/requests/new/_ai/VisualizationPanel.tsx",
  "app/(app)/requests/new/_ai/ai-view.ts",
  "app/(app)/requests/new/steps.ts",
  "app/(app)/switch-role/SwitchRoleForm.tsx",
  "app/(app)/ui-kit/BuyerLive.tsx",
  "app/(app)/ui-kit/FormSample.tsx",
  "app/(app)/ui-kit/MaskSamples.tsx",
  "app/(app)/ui-kit/MasterLive.tsx",
  "app/(app)/ui-kit/OperatorLive.tsx",
  "app/(app)/ui-kit/OverlaySamples.tsx",
  "app/(app)/welcome/WelcomeForm.tsx",
  "app/global-error.tsx",
  "features/delivery/request-location.ts",
  "features/format/format.ts",
  "features/signing/state.ts",
  "kit/BackLink.tsx",
  "kit/Bars.tsx",
  "kit/ButtonBase.tsx",
  "kit/Chat.tsx",
  "kit/ChatComposer.tsx",
  "kit/CityField.tsx",
  "kit/ContactActions.tsx",
  "kit/CopyButton.tsx",
  "kit/DataTable.tsx",
  "kit/Dialog.tsx",
  "kit/EmailField.tsx",
  "kit/Explain.tsx",
  "kit/FirstSteps.tsx",
  "kit/HelpBlock.tsx",
  "kit/IbanField.tsx",
  "kit/IinField.tsx",
  "kit/InstagramField.tsx",
  "kit/LengthField.tsx",
  "kit/MapLink.tsx",
  "kit/MoneyField.tsx",
  "kit/NowNext.tsx",
  "kit/Pagination.tsx",
  "kit/PhoneField.tsx",
  "kit/PhotoGallery.tsx",
  "kit/Progress.tsx",
  "kit/Rating.tsx",
  "kit/Sheet.tsx",
  "kit/SignaturePad.tsx",
  "kit/Skeleton.tsx",
  "kit/Steps.tsx",
  "kit/TextLink.tsx",
  "kit/Toaster.tsx",
  "kit/Uploader.tsx",
  "kit/WizardHeader.tsx",
  "kit/WorkCard.tsx",
  "kit/fields.tsx",
  "kit/length-logic.ts",
  "kit/money-logic.ts",
  "kit/network.ts",
  "modules/ai/schema.ts",
  "modules/identity/iban.ts",
  "modules/requests/pre-contract-schema.ts",
  "modules/requests/schema.ts",
];

const rel = (file: string) => path.relative(SRC, file).split(path.sep).join("/");

describe("клиентский код не тянет весь словарь", () => {
  it("корень ru и ru/app достижимы из клиента только через известных нарушителей", () => {
    const graph = walkClientGraph(SRC, FORBIDDEN);
    const found = graph.violators.map(rel);
    const fresh = found.filter((f) => !KNOWN_VIOLATORS.includes(f));
    const extra = KNOWN_VIOLATORS.filter((f) => !found.includes(f));

    const chains = graph.violators
      .filter((f) => fresh.includes(rel(f)))
      .slice(0, 20)
      .map((f) => [...graph.chainTo(f).map(rel), "i18n/ru.ts"].join(" → "));
    expect(
      fresh,
      `Клиентский код берёт тексты из корня словаря. Импортируйте листовой модуль (@/i18n/ru/<зона> или @/i18n/ru/app/<экран>).\n${chains.join("\n")}`,
    ).toEqual([]);
    expect(extra, "Файл из KNOWN_VIOLATORS больше не нарушает правило: уберите его из списка").toEqual([]);
    // Заодно страхуем сам обход: без корней сторож был бы вечно зелёным.
    expect(graph.roots.length).toBeGreaterThan(50);
  });
});

describe("сторож: разбор импортов", () => {
  it("значимые виды импорта дают рёбра", () => {
    const source = `
      import { a } from "@/a";
      import b from '@/b';
      import "@/side";
      export { c } from "@/c";
      export * from "@/barrel";
      export * as ns from "@/ns";
      const lazy = () => import("@/lazy");
    `;
    expect(importsOf(source)).toEqual(["@/a", "@/b", "@/side", "@/c", "@/barrel", "@/ns", "@/lazy"]);
  });

  it("import type и export type рёбер не дают, а import { type A, B } — даёт", () => {
    const source = `
      import type { T } from "@/types";
      import type Def from "@/def";
      export type { U } from "@/u";
      export type * from "@/all";
      import { type A, B } from "@/mixed";
    `;
    expect(importsOf(source)).toEqual(["@/mixed"]);
  });

  it("многострочные импорты учитываются", () => {
    const source = `import {
      one,
      two as second,
    } from "@/i18n/ru";
    export {
      three,
    } from "./three";`;
    expect(importsOf(source)).toEqual(["@/i18n/ru", "./three"]);
  });

  it("закомментированные импорты и ссылки в строках не считаются", () => {
    const source = `
      // import { ru } from "@/i18n/ru";
      /* import { ru } from "@/i18n/ru"; */
      const url = "https://example.test/x"; // import "@/nope"
      import { ok } from "@/ok";
    `;
    expect(importsOf(source)).toEqual(["@/ok"]);
    expect(stripComments('const a = "//не комментарий";')).toBe('const a = "//не комментарий";');
  });

  it("директиву читает только в начале файла, после комментариев", () => {
    expect(directiveOf('"use client";\nimport x from "y";')).toBe("client");
    expect(directiveOf("// шапка\n'use server';\n")).toBe("server");
    expect(directiveOf('/* a */\n\n"use client"\n')).toBe("client");
    expect(directiveOf('import x from "y";\n"use client";')).toBeNull();
  });
});

describe("сторож: обход графа на образцах", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "client-graph-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const write = (name: string, body: string) => {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
    return file;
  };
  const dict = write("i18n/ru.ts", "export const ru = {};\n");
  const dictApp = write("i18n/ru/app/index.ts", "export const app = {};\n");
  const forbidden = [dict, dictApp];
  const entry = (f: string) => path.relative(dir, f).split(path.sep).join("/");

  it("находит нарушителя через относительный путь, @/, бочку и import()", () => {
    write("client-a.tsx", '"use client";\nimport { w } from "@/lib/wrap";\nexport const A = w;\n');
    write("lib/wrap.ts", 'import { b } from "./barrel";\nexport const w = b;\n');
    write("lib/barrel/index.ts", 'export * from "./leaf";\n');
    write("lib/barrel/leaf.ts", 'import { ru } from "@/i18n/ru";\nexport const b = ru;\n');
    write("client-b.tsx", "'use client'\nexport const lazy = () => import(\"@/lib/dyn\");\n");
    write("lib/dyn.ts", 'import {\n  app,\n} from "@/i18n/ru/app";\nexport const d = app;\n');

    const result = walkClientGraph(dir, forbidden);
    expect(result.violators.map(entry)).toEqual(["lib/barrel/leaf.ts", "lib/dyn.ts"]);
    expect(result.chainTo(path.join(dir, "lib/barrel/leaf.ts")).map(entry)).toEqual([
      "client-a.tsx",
      "lib/wrap.ts",
      "lib/barrel/index.ts",
      "lib/barrel/leaf.ts",
    ]);
  });

  it("не заходит в файлы «use server», пропускает import type и не считает серверный код", () => {
    write("c1.tsx", '"use client";\nimport { act } from "@/actions";\nimport type { Dict } from "@/types-only";\nexport const C = act;\n');
    write("actions.ts", '"use server";\nimport { ru } from "@/i18n/ru";\nexport const act = async () => ru;\n');
    write("types-only.ts", 'import { ru } from "@/i18n/ru";\nexport type Dict = typeof ru;\n');
    write("server-page.tsx", 'import { ru } from "@/i18n/ru";\nexport default function P() { return ru; }\n');
    write("clean-client.tsx", '"use client";\nimport { kit } from "@/i18n/ru/leaf";\nexport const K = kit;\n');
    write("i18n/ru/leaf.ts", "export const kit = {};\n");

    const names = walkClientGraph(dir, forbidden).violators.map(entry);
    expect(names).not.toContain("actions.ts");
    expect(names).not.toContain("types-only.ts");
    expect(names).not.toContain("server-page.tsx");
    expect(names).not.toContain("clean-client.tsx");
  });

  it("тестовые файлы и каталоги test/ корнями не служат", () => {
    write("only.test.tsx", '"use client";\nimport { ru } from "@/i18n/ru";\n');
    write("helpers.test-utils.ts", '"use client";\nimport { ru } from "@/i18n/ru";\n');
    write("test/setup.ts", '"use client";\nimport { ru } from "@/i18n/ru";\n');
    const names = walkClientGraph(dir, forbidden).violators.map(entry);
    expect(names).not.toContain("only.test.tsx");
    expect(names).not.toContain("helpers.test-utils.ts");
    expect(names).not.toContain("test/setup.ts");
  });

  it("резолвит расширения и index, пакеты пропускает", () => {
    write("r/x.ts", "");
    write("r/y.tsx", "");
    write("r/z/index.ts", "");
    const from = path.join(dir, "r/from.ts");
    expect(resolveImport(dir, from, "./x")).toBe(path.join(dir, "r/x.ts"));
    expect(resolveImport(dir, from, "@/r/y")).toBe(path.join(dir, "r/y.tsx"));
    expect(resolveImport(dir, from, "./z")).toBe(path.join(dir, "r/z/index.ts"));
    expect(resolveImport(dir, from, "react")).toBeNull();
    expect(resolveImport(dir, from, "./missing")).toBeNull();
  });
});
