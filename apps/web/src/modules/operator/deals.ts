import type { DealStatus, MoneyTransactionStatus, MoneyTransactionType, PaymentProviderKind } from "@/generated/prisma/enums";
import { fileUrl } from "@/modules/files";
import { operatorNameOf, parsePhone, type CurrentUser } from "@/modules/identity";
import { isTestProvider, moneyView, type MoneyBlock, type Split } from "@/modules/payments";
import { db, Prisma } from "@/platform/db";
import { fail } from "@/platform/errors";
import { KAZAKH_LETTERS, PLAIN_LETTERS, plainLetters } from "@/platform/plain-letters";
import { assertOperator } from "./access";
import { isManualType, type ManualOperationType } from "./money";
import type { DealFilterInput, DealSearchInput } from "./schemas";
import { awaitsBankAfterDispute, settlementOf } from "./settlement";

/**
 * Сделки глазами оператора: блок денег и журнал денег (только чтение журнала), ждущие операции manual,
 * документы с хэшами и подписями и пакет для банка на раскрытие (ADR-009, docs/bank/03 раздел 4).
 */

export type OperatorDealRow = {
  id: string;
  number: number;
  title: string;
  status: DealStatus;
  provider: PaymentProviderKind;
  /** Сделка на тестовом провайдере (мок, песочница): операции её журнала — isTest. Пометку видит только оператор. */
  isTest: boolean;
  disputeOpen: boolean;
  /** Спор решён разделом или возвратом, банк ещё не подтвердил: статус сделки прежний, но работа уже не идёт. */
  awaitsBank: boolean;
  pendingOperations: number;
  priceTiyn: bigint;
  clientName: string | null;
  executorName: string;
  createdAt: Date;
};

async function dealRows(where: Prisma.DealWhereInput, take: number): Promise<OperatorDealRow[]> {
  const deals = await db.deal.findMany({
    where,
    orderBy: { number: "desc" },
    take,
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      paymentProvider: true,
      priceTiyn: true,
      createdAt: true,
      client: { select: { fullName: true, displayName: true } },
      executor: { select: { legalName: true } },
      disputes: { select: { status: true, outcome: true } },
      _count: { select: { transactions: { where: { status: "PENDING", provider: "MANUAL" } } } },
    },
  });
  return deals.map((d) => ({
    id: d.id,
    number: d.number,
    title: d.title,
    status: d.status,
    provider: d.paymentProvider,
    isTest: isTestProvider(d.paymentProvider),
    disputeOpen: d.disputes.some((x) => x.status === "OPEN"),
    awaitsBank: awaitsBankAfterDispute(d.status, d.disputes),
    pendingOperations: d._count.transactions,
    priceTiyn: d.priceTiyn,
    clientName: operatorNameOf(d.client),
    executorName: d.executor.legalName,
    createdAt: d.createdAt,
  }));
}

/** Больше в ответ на поиск не нужно: имя уточняют. */
const SEARCH_LIMIT = 50;

/** Список сделок: новые сверху; отбор — точный номер и статус (в адресе страницы, поэтому без имён и телефонов). */
export async function listOperatorDeals(operator: CurrentUser, filter: DealFilterInput = {}): Promise<OperatorDealRow[]> {
  assertOperator(operator);
  return dealRows({ number: filter.deal, status: filter.status }, 200);
}

/** Знаки шаблона LIKE в запросе — буквы: иначе «%» нашёл бы все сделки. */
const literal = (q: string) => q.replace(/[\\%_]/g, "\\$&");

const LETTERS = KAZAKH_LETTERS + KAZAKH_LETTERS.toUpperCase();
const LETTERS_PLAIN = PLAIN_LETTERS + PLAIN_LETTERS;

/** Имя в базе — тем же написанием, что даёт `plainLetters`: без регистра и без различий казахской и русской раскладки. */
const plainName = (column: Prisma.Sql) => Prisma.sql`translate(lower(coalesce(${column}, '')), ${LETTERS}, ${LETTERS_PLAIN})`;

/** Сделки, у которых все слова запроса — в одном имени: покупателя, владельца профиля мастера или самой компании. */
async function dealIdsByName(q: string, take: number): Promise<string[]> {
  const words = plainLetters(q).split(" ").map((word) => `%${literal(word)}%`);
  const names = [Prisma.sql`c."fullName"`, Prisma.sql`c."displayName"`, Prisma.sql`m."fullName"`, Prisma.sql`m."displayName"`, Prisma.sql`p."legalName"`];
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT d."id"
    FROM "Deal" d
    JOIN "User" c ON c."id" = d."clientId"
    JOIN "ExecutorProfile" p ON p."id" = d."executorId"
    JOIN "User" m ON m."id" = p."userId"
    WHERE ${Prisma.join(names.map((name) => Prisma.sql`${plainName(name)} LIKE ALL (${words}::text[])`), " OR ")}
    ORDER BY d."number" DESC
    LIMIT ${take}`;
  return rows.map((r) => r.id);
}

/**
 * Поиск сделки по имени любой стороны (слова в любом порядке, но все — в одном имени; «Нұрлан» и «Нурлан», «Семёнов» и
 * «Семенов» — одно имя) или по телефону (целиком, в любой записи) — по всей базе, не среди строк списка.
 * Запрос — персональные данные: приходит только POST-ом и в журнал не пишется.
 */
export async function searchOperatorDeals(operator: CurrentUser, { q }: DealSearchInput): Promise<OperatorDealRow[]> {
  assertOperator(operator);
  const phone = parsePhone(q);
  const where: Prisma.DealWhereInput = phone ? { OR: [{ client: { phone } }, { executor: { user: { phone } } }] } : { id: { in: await dealIdsByName(q, SEARCH_LIMIT) } };
  return dealRows(where, SEARCH_LIMIT);
}

const signatureSelect = {
  signatures: { orderBy: { signedAt: "asc" }, select: { party: true, method: true, signedSha256: true, certSubject: true, verified: true, signedAt: true } },
  handSignatures: { orderBy: { signedAt: "asc" }, select: { party: true, typedName: true, imageFileId: true, documentSha256: true, ip: true, signedAt: true } },
} satisfies Prisma.DocumentSelect;

const documentSelect = {
  id: true,
  kind: true,
  number: true,
  version: true,
  sha256: true,
  status: true,
  createdAt: true,
  signedAt: true,
  ...signatureSelect,
} satisfies Prisma.DocumentSelect;

export type DealDocument = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;

/** Строка журнала денег для оператора: с реквизитами банковского документа. seq — строка (в клиент). */
export type JournalRow = {
  id: string;
  seq: string;
  type: MoneyTransactionType;
  status: MoneyTransactionStatus;
  amountTiyn: bigint;
  idempotencyKey: string;
  parentId: string | null;
  isTest: boolean;
  externalRef: string | null;
  bankDocNumber: string | null;
  bankDocDate: Date | null;
  /** Подписанная ссылка на скан банковского документа; у операций без скана — null. */
  bankDocUrl: string | null;
  error: string | null;
  createdAt: Date;
  settledAt: Date | null;
};

/** Пакет на раскрытие: акт с подписями, расписка (если сформирована documents) и суммы раздела из журнала. */
export type ReleasePackage = {
  act: DealDocument | null;
  receipt: DealDocument | null;
  releaseTiyn: bigint;
  masterTiyn: bigint;
  platformTiyn: bigint;
  /** Последнюю попытку части банк отклонил: сумма остаётся, пока операцию не повторят. */
  masterRejected: boolean;
  platformRejected: boolean;
  /** Банк принял распоряжение и провёл обе части — пакет нужен только для истории. */
  done: boolean;
};

export type OperatorDeal = {
  deal: {
    id: string;
    number: number;
    title: string;
    status: DealStatus;
    provider: PaymentProviderKind;
    /** Тестовый провайдер (мок, песочница) — пометка только у оператора. */
    isTest: boolean;
    priceTiyn: bigint;
    buyerTotalTiyn: bigint;
    payoutTiyn: bigint;
    platformIncomeTiyn: bigint;
    signedAt: Date | null;
    /** id покупателя — для «Показать ИИН полностью» (checkIdentity). */
    clientId: string;
    clientName: string | null;
    /** Последние 4 цифры ИИН покупателя; `null` — ещё не указан. */
    clientIinLast4: string | null;
    /** Телефон покупателя полностью: оператор сверяет данные и звонит сторонам. */
    clientPhone: string;
    /** Телефон владельца аккаунта мастера полностью. */
    executorPhone: string;
    executorNumber: number;
    executorName: string;
    /** Номер заявки сделки — ссылка «Заявка и её файлы». */
    requestNumber: number;
    /** Отклик сделки — по нему читается переписка сторон. */
    offerId: string;
  };
  money: MoneyBlock;
  journal: JournalRow[];
  pending: { id: string; type: ManualOperationType; amountTiyn: bigint; createdAt: Date }[];
  documents: DealDocument[];
  openDisputeId: string | null;
  /** Суммы по решению спора (раздел, полный возврат); спор деньги не менял — `null`: действуют суммы оферты. */
  settlement: Split | null;
  /** Спор решён разделом или возвратом, банк ещё не подтвердил. */
  awaitsBank: boolean;
  releasePackage: ReleasePackage | null;
};

const latest = (docs: DealDocument[], kind: DealDocument["kind"]) => docs.filter((d) => d.kind === kind && d.status !== "SUPERSEDED").at(-1) ?? null;

/** Пакет показывается, когда есть распоряжение о раскрытии (RELEASE); пока открыт спор, его нет (FREEZE). */
function releasePackageOf(journal: JournalRow[], docs: DealDocument[]): ReleasePackage | null {
  const release = journal.filter((r) => r.type === "RELEASE" && r.status !== "FAILED").at(-1);
  if (!release) return null;
  // Последняя попытка каждой части вместе с отклонённой: без неё отказ банка выглядел бы как «выплачено 0 ₸».
  const lastOf = (type: JournalRow["type"]) => journal.filter((r) => r.parentId === release.id && r.type === type).at(-1);
  const master = lastOf("SPLIT_MASTER");
  const platform = lastOf("SPLIT_PLATFORM");
  return {
    act: latest(docs, "ACCEPTANCE_ACT"),
    receipt: latest(docs, "RELEASE_RECEIPT"),
    releaseTiyn: release.amountTiyn,
    masterTiyn: master?.amountTiyn ?? 0n,
    platformTiyn: platform?.amountTiyn ?? 0n,
    masterRejected: master?.status === "FAILED",
    platformRejected: platform?.status === "FAILED",
    done: release.status === "SUCCEEDED" && [master, platform].every((p) => p === undefined || p.status === "SUCCEEDED"),
  };
}

export async function getOperatorDeal(operator: CurrentUser, dealId: string): Promise<OperatorDeal> {
  assertOperator(operator);
  const deal = await db.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      paymentProvider: true,
      priceTiyn: true,
      buyerTotalTiyn: true,
      payoutTiyn: true,
      platformIncomeTiyn: true,
      signedAt: true,
      offerId: true,
      client: { select: { id: true, fullName: true, displayName: true, phone: true, iinLast4: true } },
      executor: { select: { publicNumber: true, legalName: true, user: { select: { phone: true } } } },
      request: { select: { number: true } },
      documents: { orderBy: [{ createdAt: "asc" }, { version: "asc" }], select: documentSelect },
      disputes: { orderBy: { createdAt: "asc" }, select: { id: true, status: true, outcome: true, masterShareTiyn: true } },
      transactions: { orderBy: { seq: "asc" }, include: { bankDocFile: { select: { provider: true, storageKey: true } } } },
    },
  });
  if (!deal) return fail.notFound();
  const journal: JournalRow[] = await Promise.all(deal.transactions.map(async (m) => ({
    id: m.id,
    seq: m.seq.toString(),
    type: m.type,
    status: m.status,
    amountTiyn: m.amountTiyn,
    idempotencyKey: m.idempotencyKey,
    parentId: m.parentId,
    isTest: m.isTest,
    externalRef: m.externalRef,
    bankDocNumber: m.bankDocNumber,
    bankDocDate: m.bankDocDate,
    bankDocUrl: m.bankDocFile && (await fileUrl(m.bankDocFile)),
    error: m.error,
    createdAt: m.createdAt,
    settledAt: m.settledAt,
  })));
  const pending = deal.transactions.flatMap(({ id, type, provider, status, amountTiyn, createdAt }) =>
    provider === "MANUAL" && status === "PENDING" && isManualType(type) ? [{ id, type, amountTiyn, createdAt }] : [],
  );
  return {
    deal: {
      id: deal.id,
      number: deal.number,
      title: deal.title,
      status: deal.status,
      provider: deal.paymentProvider,
      isTest: isTestProvider(deal.paymentProvider),
      priceTiyn: deal.priceTiyn,
      buyerTotalTiyn: deal.buyerTotalTiyn,
      payoutTiyn: deal.payoutTiyn,
      platformIncomeTiyn: deal.platformIncomeTiyn,
      signedAt: deal.signedAt,
      clientId: deal.client.id,
      clientName: operatorNameOf(deal.client),
      clientIinLast4: deal.client.iinLast4,
      clientPhone: deal.client.phone,
      executorPhone: deal.executor.user.phone,
      executorNumber: deal.executor.publicNumber,
      executorName: deal.executor.legalName,
      requestNumber: deal.request.number,
      offerId: deal.offerId,
    },
    money: await moneyView(deal.id),
    journal,
    pending,
    documents: deal.documents,
    openDisputeId: deal.disputes.find((d) => d.status === "OPEN")?.id ?? null,
    settlement: settlementOf(deal.priceTiyn, deal.disputes),
    awaitsBank: awaitsBankAfterDispute(deal.status, deal.disputes),
    releasePackage: releasePackageOf(journal, deal.documents),
  };
}
