import { ru } from "@/i18n/ru";
import { ActionDock, ButtonLink, Card, List, ListRow, Money, NowNext, PageTitle, Section, Split, Stack, TextLink } from "@/kit";
import { computeDealMoney } from "@/modules/payments";
import { to } from "../../_shell/paths";
import { SUPPORT_HREF } from "../../_shell/support";
import { HowToTakeOrder } from "../../executor/_parts/HowToTakeOrder";
import type { LegalForm } from "./_parts/schema";
import { guestLoginHref, stepHref } from "./_parts/steps";

const t = ru.app.masterRegister;
const s = t.status;

/** То, что экрану статуса нужно от регистрации (`getMyRegistration`): номер — только последние 4 цифры. */
export type RegistrationView = {
  status: "PENDING" | "APPROVED" | "REJECTED";
  legalForm: LegalForm;
  legalName: string;
  binIinLast4: string;
  rejectReason: string | null;
};

/** Анкета, как её получил сервис: форма работы, наименование, ИИН или БИН — 4 цифры. */
function Summary({ registration }: { registration: RegistrationView }) {
  return (
    <Section title={s.summaryTitle}>
      <Card padded={false}>
        <List>
          <ListRow label={s.form} value={t.form.legalForms[registration.legalForm]} />
          <ListRow label={registration.legalForm === "SELF_EMPLOYED" ? s.fullName : s.legalName} value={registration.legalName} stacked />
          <ListRow label={registration.legalForm === "TOO" ? s.bin : s.iin} value={s.masked(registration.binIinLast4)} />
        </List>
      </Card>
    </Section>
  );
}

/** Состояние документов мастера (`getOwnKyc`); `null` — узнать не удалось. */
export type KycState = "NOT_SUBMITTED" | "PENDING" | "VERIFIED" | "REJECTED";

/** Документы ждут мастера: не поданы или отклонены — тогда «Загрузить документы» главное действие экрана. */
export const documentsWanted = (kyc: KycState | null): boolean => kyc === "NOT_SUBMITTED" || kyc === "REJECTED";

const KYC_HREF = to("/executor/profile/kyc");

/** «Ваши сделки»: у мастера до одобрения вкладки «Сделки» нет, а сделки есть (одобрение сняли или оно ещё не пришло). */
function DealsLink() {
  return <TextLink href={to("/deals")}>{ru.app.masterDeal.list.yours}</TextLink>;
}

/**
 * На проверке: что проверяем и что можно сделать, пока ждёте. Документы не поданы или отклонены — главное действие
 * «Загрузить документы» (в доке); поданы или проверены — строка с их состоянием, главного действия нет. Счёт и
 * портфолио — строками; ниже — «Как взять заказ» со строкой о том, что заявки откроются после проверки.
 */
function Pending({ registration, kyc }: { registration: RegistrationView; kyc: KycState | null }) {
  const p = s.pending;
  const documentsRow =
    kyc === "PENDING" || kyc === "VERIFIED" ? (
      <ListRow label={p.documentsRow} value={p.documentsState[kyc]} href={KYC_HREF} />
    ) : kyc === null ? (
      <ListRow label={p.documents} href={KYC_HREF} />
    ) : null;
  return (
    <Split
      main={
        <Stack gap="section">
          <NowNext now={{ title: p.now, body: documentsWanted(kyc) ? `${p.body} ${p.documentsWhy}` : p.body }} next={p.next} />
          <Section title={p.meanwhileTitle}>
            <Card padded={false}>
              <List>
                {documentsRow}
                <ListRow label={p.payout} href={to("/executor/profile/payout")} />
                <ListRow label={p.portfolio} href={to("/executor/portfolio")} />
              </List>
            </Card>
          </Section>
          <HowToTakeOrder beforeApproval />
        </Stack>
      }
      aside={
        <Stack gap="section">
          <Section title={p.checksTitle}>
            <Card>
              <ul className="flex list-disc flex-col gap-2 pl-6 text-body text-ink">
                {p.checks.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Card>
          </Section>
          <Stack>
            <Summary registration={registration} />
            <div>
              <p className="text-body text-muted">{p.mistake}</p>
              <TextLink href={SUPPORT_HREF}>{p.support}</TextLink>
            </div>
          </Stack>
        </Stack>
      }
    />
  );
}

/**
 * Статус регистрации мастера — дом мастера до одобрения: на проверке, одобрено (к заявкам; оба — с «Как взять заказ»), отказ (причина и «Исправить и
 * отправить заново» — та же анкета с первого шага). Вложенным экраном не является: «Назад» нет. Номер — только 4 цифры. `hasDeals` — у мастера есть сделки: под
 * «Сейчас» ссылка «Ваши сделки» (до одобрения вкладки «Сделки» нет). `canFixIdentity` — после отказа ФИО и ИИН ещё можно
 * исправить (ADR-021).
 */
export function RegisterStatus({
  registration,
  kyc = null,
  hasDeals = false,
  canFixIdentity = false,
}: {
  registration: RegistrationView;
  kyc?: KycState | null;
  hasDeals?: boolean;
  canFixIdentity?: boolean;
}) {
  if (registration.status === "PENDING") {
    return (
      <Stack gap="section">
        <PageTitle title={s.title} />
        <Pending registration={registration} kyc={kyc} />
        {hasDeals && <DealsLink />}
        {documentsWanted(kyc) && (
          <ActionDock>
            <ButtonLink href={KYC_HREF}>{s.pending.documents}</ButtonLink>
          </ActionDock>
        )}
      </Stack>
    );
  }
  const approved = registration.status === "APPROVED";
  const now = approved
    ? { title: s.approved.now, body: s.approved.body }
    : { title: s.rejected.now, body: registration.rejectReason ? s.rejected.reason(registration.rejectReason) : s.rejected.noReason };
  return (
    <Stack gap="section">
      <PageTitle title={s.title} />
      <Split
        main={
          <Stack gap="section">
            <NowNext now={now} next={approved ? s.approved.next : s.rejected.next} />
            {approved && <HowToTakeOrder beforeApproval={false} />}
            {!approved && canFixIdentity && <p className="text-body text-ink">{s.rejected.canFixIdentity}</p>}
          </Stack>
        }
        aside={<Summary registration={registration} />}
      />
      {hasDeals && !approved && <DealsLink />}
      <ActionDock>
        {approved ? (
          <ButtonLink href={to("/executor/requests")}>{s.approved.action}</ButtonLink>
        ) : (
          <ButtonLink href={stepHref("form")}>{s.rejected.action}</ButtonLink>
        )}
      </ActionDock>
    </Stack>
  );
}

/** Цена заказа в примере гостю: 200 000 ₸ в тиынах. Остальные суммы считает `computeDealMoney`. */
const EXAMPLE_PRICE_TIYN = 200_000n * 100n;

/** Гость: что нужно для регистрации, сколько и когда получит мастер, и вход с выбранной ролью мастера и возвратом сюда. */
export function RegisterGuest() {
  const g = t.guest;
  const money = computeDealMoney(EXAMPLE_PRICE_TIYN);
  return (
    <div className="desktop:mx-auto desktop:max-w-narrow">
      <Stack gap="section">
        <PageTitle title={g.title} back={{ href: to("/"), label: t.backHome }} lead={g.lead} />
        <Section title={g.stepsTitle}>
          <Card>
            {/* Номер шага — номер пункта списка: подписи «Шаг N» над каждым пунктом не нужны. */}
            <ol className="flex list-decimal flex-col gap-4 pl-6 text-body text-ink">
              {g.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </Card>
        </Section>
        <Section title={g.money.title}>
          <Card padded={false}>
            <List>
              <ListRow label={g.money.price} value={<Money tiyn={money.priceTiyn} />} />
              <ListRow label={g.money.guarantee} value={<Money tiyn={money.guaranteeTiyn} />} />
              <ListRow label={g.money.payout} value={<Money tiyn={money.payoutTiyn} />} />
            </List>
          </Card>
          <p className="text-body text-muted">{g.money.note}</p>
        </Section>
        <ActionDock>
          <ButtonLink href={guestLoginHref()}>{g.action}</ButtonLink>
        </ActionDock>
      </Stack>
    </div>
  );
}
