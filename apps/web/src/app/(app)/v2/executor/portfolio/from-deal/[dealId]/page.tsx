import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ru } from "@/i18n/ru";
import { ActionDock, ButtonLink, Narrow, Notice, PageTitle, Stack } from "@/kit";
import { getDealPortfolioDraft, listFurnitureTypes, type DealPortfolioDraft } from "@/modules/companies";
import { getDevice } from "@/platform/device";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { requireMaster } from "../../../../../_shell/auth";
import { to } from "../../../../../_shell/paths";
import { REGISTER } from "../../../_parts/approved";
import { FromDealForm } from "../../_parts/FromDealForm";
import { FromDealNote } from "../../_parts/FromDealNote";
import { readForOwner } from "../../_parts/read";
import { workHref } from "../../_parts/work-view";

const t = ru.app.masterPortfolio.fromDeal;

export const metadata: Metadata = { title: t.metaTitle };

type Props = { params: Promise<{ dealId: string }> };

type Read = { draft: DealPortfolioDraft; types: { id: string; name: string }[] } | { draft: null; types: [] };

/**
 * «Работа из сделки» (флаг dealPortfolio; v1 `/executor/portfolio/from-deal/<id>`): итоговые фото сдачи, тип и стиль из
 * заявки, место — город. Те же функции модуля companies, что v1 (`getDealPortfolioDraft`, `createPortfolioFromDeal`).
 * Флаг выключен — «Страница не найдена»; чужая и несуществующая сделка — тоже 404, без раскрытия; незавершённая —
 * объяснение. Работа уже есть — пометка и «Открыть работу» (главное действие); фото сдачи нет — объяснение без действия.
 * «Назад» — «К сделке».
 */
export default async function FromDealPage({ params }: Props) {
  if (!isEnabled("dealPortfolio")) notFound();
  const { dealId } = await params;
  const { user, status } = await requireMaster(to(`/executor/portfolio/from-deal/${encodeURIComponent(dealId)}`));
  const device = await getDevice();
  const read = await readForOwner<Read>(status, async () => {
    try {
      const draft = await getDealPortfolioDraft(user, dealId);
      return { draft, types: (await listFurnitureTypes()).map(({ id, name }) => ({ id, name })) };
    } catch (e) {
      if (isAppError(e) && e.code === "NOT_FOUND") notFound();
      if (isAppError(e) && e.code === "CONFLICT") return { draft: null, types: [] };
      throw e;
    }
  });
  // Нет профиля мастера — регистрация, как на остальных экранах портфолио.
  if ("gate" in read) redirect(REGISTER);
  const { draft, types } = read.data;

  const back = { href: to(`/deals/${encodeURIComponent(dealId)}`), label: t.back };
  const page = (lead: string | null, body: ReactNode) => (
    <Stack gap="section">
      <PageTitle title={t.title} back={back} {...(lead ? { lead } : {})} />
      {device === "desktop" ? <Narrow>{body}</Narrow> : body}
    </Stack>
  );

  if (draft === null) return page(null, <Notice tone="info">{t.errors.notCompleted}</Notice>);

  const lead = t.lead(draft.dealNumber);
  if (draft.existingItemId) {
    return page(
      lead,
      <Stack>
        <FromDealNote dealId={draft.dealId} dealNumber={draft.dealNumber} consent={draft.consent} />
        <p className="text-body text-ink">{t.already}</p>
        <ActionDock>
          <ButtonLink href={workHref(draft.existingItemId)}>{t.open}</ButtonLink>
        </ActionDock>
      </Stack>,
    );
  }
  const photos = draft.photos.flatMap((p) => (p.src ? [{ id: p.id, src: p.src }] : []));
  if (photos.length === 0) return page(lead, <Notice tone="info">{t.noPhotos}</Notice>);

  return page(
    lead,
    <Stack>
      {!draft.consent && <Notice tone="info">{t.waitingConsent}</Notice>}
      <FromDealForm
        device={device}
        dealId={draft.dealId}
        photos={photos}
        types={types}
        initial={{ furnitureTypeId: draft.furnitureTypeId ?? "", style: draft.style, title: draft.title, description: "", place: draft.place, price: "", published: true }}
      />
    </Stack>,
  );
}
