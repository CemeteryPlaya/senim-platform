import { randomUUID } from "node:crypto";
import writeExcelFile from "write-excel-file/node";
import type { LegalForm } from "@/generated/prisma/enums";
import { ru } from "@/i18n/ru";
import { recordAudit } from "@/modules/audit";
import { actorOf, formatPhone, revealForRegistry, type CurrentUser, type PartyDetails } from "@/modules/identity";
import { db } from "@/platform/db";
import { AppError, fail } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { logger } from "@/platform/logger";
import { assertOperator } from "./access";

/**
 * Реестр субмерчантов для платёжного партнёра (ADR-017, спека стенда VPS, 5.7). В реестр попадают мастера web с
 * одобренной регистрацией, проверенными документами и не заблокированные. Экран видит только последние 4 символа
 * (`listSubmerchants`, без раскрытия); открытые ИИН/БИН, IBAN, телефон и e-mail — только в файле (`buildSubmerchantsXlsx`):
 * identity раскрывает их оператору со вторым фактором, файл собирается по запросу и не хранится. Значения не логировать.
 */

const t = ru.operator.submerchants;

/** Заголовки 13 столбцов шаблона партнёра, дословно (строка 1 листа). */
export const SUBMERCHANT_COLUMNS = t.columns;
/** Имя листа шаблона — с пробелом в конце, как у партнёра. */
export const SUBMERCHANT_SHEET = t.sheet;

/** Правовая форма в реестре: ТОО — «ТОО»; ИП и самозанятый — «ИП» (у партнёра других нет). */
export type SubmerchantLegalForm = (typeof t.legalForms)[keyof typeof t.legalForms];

/** Строка реестра — открытые значения из identity; null — не указано (ячейка пустая). */
export type SubmerchantRow = {
  legalName: string;
  legalForm: SubmerchantLegalForm;
  binIin: string | null;
  directorName: string | null;
  directorIin: string | null;
  phone: string | null;
  email: string | null;
  iban: string | null;
};

const formOf = (legalForm: LegalForm | null): SubmerchantLegalForm => (legalForm === "TOO" ? t.legalForms.TOO : t.legalForms.IP);

/**
 * Реквизиты identity → строка реестра. Директор — подписант стороны (у ТОО — директор, у ИП и самозанятого — владелец);
 * ИИН директора у ТОО — ИИН подписанта, у ИП и самозанятого — ИИН стороны (bin_iin).
 */
export function toRow(d: PartyDetails): SubmerchantRow {
  return {
    legalName: d.legalName ?? "",
    legalForm: formOf(d.legalForm),
    binIin: d.binIin,
    directorName: d.signerFullName,
    directorIin: d.legalForm === "TOO" ? d.signerIin : d.binIin,
    phone: d.phone,
    email: d.email,
    iban: d.payoutIban,
  };
}

/**
 * Ячейки строки `n` (с 1) по порядку столбцов шаблона. ОКЭД, банк и БИК — пусто (не выдумываем: оператор дописывает перед
 * отправкой); лицензируемая категория — «Нет»; казахстанский телефон — как в образце шаблона «+7 701 000 00 00».
 */
export function registryCells(row: SubmerchantRow, n: number): string[] {
  return [
    String(n),
    row.legalName,
    row.legalForm,
    row.binIin ?? "",
    "",
    t.notLicensed,
    row.directorName ?? "",
    row.directorIin ?? "",
    row.phone ? formatPhone(row.phone) : "",
    row.email ?? "",
    row.iban ?? "",
    "",
    "",
  ];
}

/** Ширины столбцов, в символах: файл открывается читаемым. */
const WIDTHS = [5, 40, 16, 16, 30, 20, 32, 16, 20, 28, 26, 24, 14];

/**
 * Файл xlsx: один лист, строка 1 — заголовки, дальше строки с № от 1. Каждая ячейка — строка (`type: String`), никогда
 * формула: значение вида `=HYPERLINK(…)` из наименования мастера у партнёра не исполняется.
 */
export async function submerchantsXlsx(rows: readonly SubmerchantRow[]): Promise<Buffer> {
  const text = (value: string) => ({ value, type: String });
  const data = [SUBMERCHANT_COLUMNS.map(text), ...rows.map((row, i) => registryCells(row, i + 1).map(text))];
  return writeExcelFile(data, { sheet: SUBMERCHANT_SHEET, columns: WIDTHS.map((width) => ({ width })), stickyRowsCount: 1 }).toBuffer();
}

/** Чего не хватает в реестре, по проекции web без раскрытия: счёта для выплат и подтверждённой почты. */
export function missingOf(p: { payoutIbanLast4: string | null; emailVerifiedAt: Date | null }): ("iban" | "email")[] {
  const missing: ("iban" | "email")[] = [];
  if (!p.payoutIbanLast4) missing.push("iban");
  if (!p.emailVerifiedAt) missing.push("email");
  return missing;
}

/** Мастера реестра: регистрация одобрена, документы проверены, не заблокирован. Порядок — по номеру исполнителя. */
async function registryMasters() {
  return db.executorProfile.findMany({
    where: { status: "APPROVED", kycStatus: "VERIFIED", user: { blockedAt: null } },
    orderBy: { publicNumber: "asc" },
    select: { id: true, userId: true, legalForm: true, legalName: true, binIinLast4: true, payoutIbanLast4: true, user: { select: { emailVerifiedAt: true } } },
  });
}

export type SubmerchantListItem = {
  executorId: string;
  legalName: string;
  legalForm: SubmerchantLegalForm;
  binIinLast4: string;
  ibanLast4: string | null;
  missing: ("iban" | "email")[];
};

/** Экран реестра: мастера с последними 4 символами ИИН/БИН и IBAN и пометкой, чего не хватает. Без раскрытия. */
export async function listSubmerchants(actor: CurrentUser): Promise<SubmerchantListItem[]> {
  assertOperator(actor);
  const masters = await registryMasters();
  return masters.map((m) => ({
    executorId: m.id,
    legalName: m.legalName,
    legalForm: formOf(m.legalForm),
    binIinLast4: m.binIinLast4,
    ibanLast4: m.payoutIbanLast4 || null,
    missing: missingOf({ payoutIbanLast4: m.payoutIbanLast4, emailVerifiedAt: m.user.emailVerifiedAt }),
  }));
}

/**
 * Выгрузка реестра: identity раскрывает мастеров реестра (ссылка `registry:<exportId>`), файл собирается в памяти, выгрузка
 * пишется в журнал аудита (`operator.submerchants.exported`: кто, сколько строк, идентификатор выгрузки — без ПДн).
 * Флаг `submerchantRegistry` выключен — NOT_FOUND. Свежесть второго фактора проверяет вызывающий (код в том же запросе).
 *
 * Неполный реестр не отдаётся: если identity раскрыл не всех мастеров экрана или у раскрытого нет наименования или
 * БИН/ИИН — UNAVAILABLE с причиной `registry_incomplete` (без файла и аудита выгрузки). Иначе партнёр получил бы реестр
 * без мастера, и выплата тому встала бы. В лог — только числа «ожидалось/получено».
 */
export async function buildSubmerchantsXlsx(actor: CurrentUser): Promise<{ file: Buffer; rows: number; exportId: string }> {
  assertOperator(actor);
  if (!isEnabled("submerchantRegistry")) return fail.notFound();
  const exportId = randomUUID();
  const masters = await registryMasters();
  const revealed = new Map((await revealForRegistry(actor, masters.map((m) => m.userId), exportId)).map((d) => [d.userId, d]));
  // Порядок строк — как на экране; каждый мастер экрана — со своими наименованием и БИН/ИИН.
  const complete = masters.flatMap((m) => {
    const d = revealed.get(m.userId);
    return d?.legalName && d.binIin ? [d] : [];
  });
  if (complete.length !== masters.length) {
    logger.warn("operator.submerchants.incomplete", { expected: masters.length, received: complete.length });
    throw new AppError("UNAVAILABLE", t.incomplete, { reason: "registry_incomplete" });
  }
  const rows = complete.map(toRow);
  const file = await submerchantsXlsx(rows);
  await recordAudit(db, {
    actor: actorOf(actor),
    action: "operator.submerchants.exported",
    entity: { type: "submerchant_registry", id: exportId },
    after: { rows: rows.length, exportId },
  });
  return { file, rows: rows.length, exportId };
}
