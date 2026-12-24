import { z } from "zod";
import type { LegalForm } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { isCityName } from "./city-name";
import { isValidFullName, normalizeFullName } from "./full-name";
import { isValidBin, isValidIin } from "./kz-id";

const t = ru.identity.registration.errors;
const a = ru.companies.address.errors;
const DISTRICT_MAX = 100;
const STREET_MAX = 200;
const digits = z.string().transform((v) => v.replace(/\s/g, ""));

/**
 * Подписант договора от исполнителя — свойство профиля, а не аккаунта (ADR-003):
 *  - ТОО — директор (представитель): ФИО и ИИН из анкеты, iin — его ИИН;
 *  - ИП — владелец: ФИО из анкеты (наименование ИП бывает фирменным — «ИП «Дала»», ФИО из него не извлечь);
 *  - самозанятый — он сам: наименование профиля и есть его ФИО.
 * У ИП и самозанятого iin: null — подписывают ИИН профиля (ИИН/БИН), он и есть ИИН владельца.
 */
export type ExecutorSigner = { fullName: string; iin: string | null };

/**
 * Место мастера — общие поля анкеты и профиля (companies): город обязателен. Район и улицу ещё присылает замороженная
 * форма v1 — они проверяются по длине, но не пишутся и не показываются (ADR-016: у мастера только город).
 */
export const addressFields = {
  city: z.string().trim().min(2, t.city).max(100, t.city).refine(isCityName, a.cityOnly),
  district: z.string().trim().max(DISTRICT_MAX, a.district(DISTRICT_MAX)).optional(),
  streetAddress: z.string().trim().max(STREET_MAX, a.street(STREET_MAX)).optional(),
};

/** Поля анкеты о подписанте. Формы присылают все; нужные форме работы проверяет refineSigner. */
export const signerFields = {
  ownerName: z.string().max(200).optional(),
  directorName: z.string().max(200).optional(),
  directorIin: digits.optional(),
};

type SignerSource = { legalForm: LegalForm; legalName: string; ownerName?: string; directorName?: string; directorIin?: string };
type Issue = { path: string[]; message: string };

function signerIssues(v: SignerSource): Issue[] {
  switch (v.legalForm) {
    case "SELF_EMPLOYED":
      return isValidFullName(v.legalName) ? [] : [{ path: ["legalName"], message: t.selfEmployedName }];
    case "IP":
      return isValidFullName(v.ownerName ?? "") ? [] : [{ path: ["ownerName"], message: t.ownerName }];
    case "TOO":
      return [
        ...(isValidFullName(v.directorName ?? "") ? [] : [{ path: ["directorName"], message: t.directorName }]),
        ...(isValidIin(v.directorIin ?? "")
          ? []
          : [{ path: ["directorIin"], message: v.directorIin ? t.directorIin : t.directorIinRequired }]),
      ];
  }
}

/** Проверка подписанта по форме работы (анкета исполнителя и добавление оператором): ошибки — к полям формы. */
export function refineSigner(v: SignerSource, ctx: { addIssue: (issue: { code: "custom"; path: string[]; message: string }) => void }): void {
  for (const issue of signerIssues(v)) ctx.addIssue({ code: "custom", ...issue });
}

/** Подписант из проверенной анкеты (после refineSigner). */
export function signerOf(v: SignerSource): ExecutorSigner {
  switch (v.legalForm) {
    case "SELF_EMPLOYED":
      return { fullName: normalizeFullName(v.legalName), iin: null };
    case "IP":
      return { fullName: normalizeFullName(v.ownerName ?? ""), iin: null };
    case "TOO":
      return { fullName: normalizeFullName(v.directorName ?? ""), iin: v.directorIin ?? "" };
  }
}

/**
 * Анкета регистрации исполнителя. Номер стороны вводит только ТОО — свой БИН. ИП и самозанятый работают по ИИН владельца
 * аккаунта (№26, Ruling U): номер стороны identity берёт из личности сам — присланный формой не читается, binIin у них
 * пуст. Если ИИН личности ещё нет, анкета присылает его полем `ownIin` (12 цифр, пробелы убираются; необязателен здесь —
 * нужен ли он, решает registerExecutor по пользователю): модуль записывает его в личность до реквизитов. У ТОО `ownIin`
 * отбрасывается.
 */
export const executorRegistrationSchema = z
  .object({
    legalForm: z.enum(["SELF_EMPLOYED", "IP", "TOO"]),
    legalName: z.string().trim().min(2, t.legalName).max(200, t.legalName),
    ownIin: digits.optional(),
    binIin: digits.optional(),
    ...addressFields,
    yearsExperience: z.coerce.number({ error: t.experience }).int(t.experience).min(0, t.experience).max(60, t.experience),
    ...signerFields,
  })
  .superRefine((v, ctx) => {
    if (v.legalForm === "TOO" && !isValidBin(v.binIin ?? "")) ctx.addIssue({ code: "custom", path: ["binIin"], message: v.binIin ? t.bin : t.binRequired });
    if (v.legalForm !== "TOO" && v.ownIin && !isValidIin(v.ownIin)) ctx.addIssue({ code: "custom", path: ["ownIin"], message: ru.identity.clientIdentity.iinInvalid });
    refineSigner(v, ctx);
  })
  .transform(({ ownerName, directorName, directorIin, binIin, ownIin, ...rest }) => ({
    ...rest,
    binIin: rest.legalForm === "TOO" ? (binIin ?? "") : "",
    ...(rest.legalForm !== "TOO" && ownIin ? { ownIin } : {}),
    signer: signerOf({ ...rest, ownerName, directorName, directorIin }),
  }));

export type ExecutorRegistrationInput = z.infer<typeof executorRegistrationSchema>;

