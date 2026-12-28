import type { ReactNode } from "react";
import { formatDateTime } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { Card, List, ListRow, Money, Narrow, NowNext, PageTitle, PhotoSlot, Section, Stack, TextLink } from "@/kit";
import type { DealView, DisputePhoto } from "@/modules/deal-core";
import { needsPosition } from "@/modules/deal-core/client";
import { resolvedOutcome } from "../../../_parts/deal-summary";
import type { DealSide } from "../../../_shell/side";
import { dealHrefs } from "../_parts/deal-card";
import { afterDispute, canSupplement, disputeTexts, photoGroups, positionRows, reasonText, resolvedRefund, resolvedShare, resolvedText } from "./dispute-view";
import { PositionForm, SupplementPosition } from "./PositionForm";

export type Dispute = NonNullable<DealView["dispute"]>;
type Photos = DisputePhoto[];

/** Причина и описание, фото (чьё — в заголовке раздела), позиции сторон — одинаково в открытом и решённом споре; `children` — под позициями. */
function DisputeFacts({ side, dispute, photos, children }: { side: DealSide; dispute: Dispute; photos: Photos; children?: ReactNode }) {
  const o = disputeTexts(side).open;
  const positions = positionRows(side, dispute);
  return (
    <>
      <Section title={o.aboutSection}>
        <Card padded={false}>
          <List>
            <ListRow label={o.reason} value={reasonText(dispute.reason, dispute.openedBy)} stacked />
            <ListRow label={o.description} value={dispute.description} stacked />
          </List>
        </Card>
      </Section>
      {photoGroups(side, photos).map((group) => (
        <Section key={group.title} title={group.title}>
          <Card>
            <ul className="grid grid-cols-3 gap-2">
              {group.photos.map((photo) => (
                <li key={photo.id}>
                  <a href={photo.src} target="_blank" rel="noopener">
                    <PhotoSlot ratio="1/1" src={photo.src} alt={photo.alt} />
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      ))}
      <Section title={o.positionsSection}>
        <Card padded={false}>
          <List>
            <ListRow label={o.yourPosition} value={positions.mine} stacked />
            <ListRow label={o.otherPosition} value={positions.other} stacked />
          </List>
        </Card>
        {children}
      </Section>
    </>
  );
}

/**
 * Открытый спор: что сейчас, деньги (покупателю — остаток в банке, мастеру — «оплата вам приостановлена» и смета мастера),
 * причина и описание, позиции сторон. Форма позиции — той стороне, чьей позиции ждут; открывший спор уже всё описал, он может
 * дополнить (тихая кнопка, без главного действия).
 */
export function OpenState({ deal, side, dispute, photos }: { deal: DealView; side: DealSide; dispute: Dispute; photos: Photos }) {
  const t = disputeTexts(side);
  const o = t.open;
  const block = deal.moneyBlock;
  const mine = needsPosition(deal.viewer, dispute);
  // Ждут позицию смотрящего — теми же словами, что на карточке сделки.
  const now = mine ? (side === "CLIENT" ? ru.app.deal.card.now.disputeMine : ru.app.master.deal.now.disputeMine) : o.now;
  // Покупателю — остаток в банке из журнала; мастеру — его смета (цена по оферте − гарантия 6%), суммы покупателя нет.
  const frozenTiyn = block.kind !== "frozen" ? null : side === "CLIENT" ? block.bankBalanceTiyn : deal.estimate.totalTiyn;
  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={o.title} back={{ href: dealHrefs(deal.id).card, label: deal.title }} lead={o.lead(deal.number, formatDateTime(dispute.createdAt))} />
        <NowNext now={now} next={now.next} />
        {frozenTiyn !== null && (
          <Card padded={false}>
            <List>
              <ListRow label={o.moneyTitle} value={<Money tiyn={frozenTiyn} />} />
            </List>
          </Card>
        )}
        <DisputeFacts side={side} dispute={dispute} photos={photos}>
          <p className="text-sub text-muted">{mine || canSupplement(side, dispute) ? o.settled.here : o.settled.support}</p>
          {canSupplement(side, dispute) && <SupplementPosition disputeId={dispute.id} side={side} />}
        </DisputeFacts>
        {mine && <PositionForm disputeId={dispute.id} side={side} />}
      </Stack>
    </Narrow>
  );
}

/**
 * Решённый спор: решение оператора словами, суммы по журналу (покупателю — возврат, мастеру — его оплата при разделе),
 * объяснение оператора и то, на чём оно основано: описание, фото и позиции сторон (только чтение). Сделка продолжается —
 * внизу ссылка на новый спор.
 */
export function ResolvedState({ deal, side, dispute, photos }: { deal: DealView; side: DealSide; dispute: Dispute; photos: Photos }) {
  const t = disputeTexts(side);
  const r = t.resolved;
  const outcome = resolvedOutcome(deal) ?? "CONTINUE";
  const block = deal.moneyBlock;
  // Банк ещё возвращает — «Вернётся вам»: «Возвращено» было бы неправдой.
  const refunding = "settled" in block && !block.settled;
  const refund = ru.app.deal.dispute.resolved;
  const moneyRow =
    side === "CLIENT"
      ? { label: refunding ? refund.refundingToYou : refund.refundedToYou, tiyn: resolvedRefund(block) }
      : { label: ru.app.masterDispute.resolved.shareToYou, tiyn: resolvedShare(block, outcome) };
  const hrefs = dealHrefs(deal.id);
  return (
    <Narrow>
      <Stack gap="section">
        <PageTitle title={r.title} back={{ href: hrefs.card, label: deal.title }} lead={r.lead(deal.number, formatDateTime(dispute.resolvedAt ?? dispute.createdAt))} />
        <NowNext now={resolvedText(side, outcome, afterDispute(deal))} />
        {/* «Продолжить» денег не двигает: вернулись они потом (отмена) — это не «по решению». */}
        {outcome !== "CONTINUE" && moneyRow.tiyn !== null && (
          <Section title={r.moneySection}>
            <Card padded={false}>
              <List>
                <ListRow label={moneyRow.label} value={<Money tiyn={moneyRow.tiyn} />} />
              </List>
            </Card>
          </Section>
        )}
        {dispute.rationale && (
          <Card padded={false}>
            <List>
              <ListRow label={r.rationale} value={dispute.rationale} stacked />
            </List>
          </Card>
        )}
        <DisputeFacts side={side} dispute={dispute} photos={photos} />
        <Stack>
          <TextLink href={hrefs.money}>{r.moneyHistory}</TextLink>
          <TextLink href={hrefs.card}>{r.toDeal}</TextLink>
          {deal.can.openDispute && <TextLink href={hrefs.openDispute}>{r.openAgain}</TextLink>}
        </Stack>
      </Stack>
    </Narrow>
  );
}
