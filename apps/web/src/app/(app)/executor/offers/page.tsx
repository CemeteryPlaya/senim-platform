import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ru } from "@/i18n/ru";
import { Card, Chips, EmptyState, List, ListRow, Money, Narrow, PageTitle, Stack, StatusChip, TextLink } from "@/kit";
import { listMyOffers } from "@/modules/requests";
import { getDevice } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { pageHref, requireMaster } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { readForMaster, REGISTER } from "../_parts/approved";
import { GATE_BACK, MasterGate } from "../_parts/MasterGate";
import { offersView, type OfferCardView, type OffersView } from "../_parts/offers-view";

const t = ru.app.masterRequests.offers;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function PriceLine({ label, tiyn }: { label: string; tiyn: bigint }) {
  return (
    <span className="text-body text-ink">
      <span className="text-sub text-muted">{label}: </span>
      <Money tiyn={tiyn} />
    </span>
  );
}

/**
 * Строка предложения — ссылка: заявка, статус (только где нужен ответ мастера или есть исход), действующая цена мастера,
 * встречная цена покупателя отдельной строкой и сведения. Сведения переносятся только между частями (« · »), часть не рвётся — без висячей точки.
 */
function OfferRow({ card }: { card: OfferCardView }) {
  return (
    <ListRow
      href={card.href}
      label={
        <span className="flex flex-col items-start gap-1">
          <span className="text-headline wrap-break-word text-ink">{card.title}</span>
          {card.status && <StatusChip tone={card.status.tone}>{card.status.text}</StatusChip>}
          {card.priceTiyn !== null && <PriceLine label={t.card.price} tiyn={card.priceTiyn} />}
          {card.buyerPriceTiyn !== null && <PriceLine label={t.card.buyerPrice} tiyn={card.buyerPriceTiyn} />}
          <span className="flex flex-wrap gap-x-1 text-sub text-muted">
            {card.meta.map((part, index) => (
              <span key={part} className="whitespace-nowrap">
                {index > 0 && "· "}
                {part}
              </span>
            ))}
          </span>
        </span>
      }
    />
  );
}

function Offers({ view }: { view: OffersView }) {
  return (
    <Stack>
      <Chips label={t.chipsLabel} items={view.chips} />
      {view.empty === "filter" ? (
        <Stack gap="tight">
          <EmptyState title={t.emptyFilter.title} body={t.emptyFilter.body} />
          <TextLink href={to("/executor/offers")}>{t.emptyFilter.showAll}</TextLink>
        </Stack>
      ) : (
        <Card padded={false}>
          <List>
            {view.cards.map((card) => (
              <OfferRow key={card.id} card={card} />
            ))}
          </List>
        </Card>
      )}
    </Stack>
  );
}

/**
 * «Мои предложения» мастера: все его предложения по заявкам — группами (ждут ответа, выбраны, закрыты), у каждого
 * заявка, статус и цена. Раздел — чипом в адресе (`?show=`). Выбранное со сделкой ведёт в сделку. Пусто — обучающий
 * экран; неодобренный мастер — экран статуса. «Назад» — «Заявки».
 */
export default async function MyOffersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { user, status } = await requireMaster(pageHref("/executor/offers", params));
  const device = await getDevice();
  const read = await readForMaster(user, status, () => listMyOffers(user));
  if ("gate" in read) {
    if (read.gate === "none") redirect(REGISTER);
    return <MasterGate status={read.gate} title={t.title} device={device} back={GATE_BACK} />;
  }

  // Замеры до оферты (плашки, итоговая цена, дата выезда) — только при флаге preContractFlows, как в v1.
  const view = offersView(read.data, typeof params.show === "string" ? params.show : undefined, new Date(), { measurements: isEnabled("preContractFlows") });
  const title = <PageTitle title={t.title} back={{ href: to("/executor/requests"), label: t.back }} />;
  if (view.empty === "none") {
    return (
      <Stack gap="section">
        {title}
        <EmptyState title={t.empty.title} body={t.empty.body} action={{ href: to("/executor/requests"), label: t.empty.action }} />
      </Stack>
    );
  }
  return (
    <Stack gap="section">
      {title}
      <Narrow>
        <Offers view={view} />
      </Narrow>
    </Stack>
  );
}
