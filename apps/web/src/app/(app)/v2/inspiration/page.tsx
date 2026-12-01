import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ru } from "@/i18n/ru";
import { ButtonLink, Chips, Columns, EmptyState, FilterList, PageTitle, Sidebar, Stack, TextLink, WorkCard } from "@/kit";
import { getCatalogFacets, listInspiration, parseInspirationFilter, type SearchParams } from "@/modules/companies";
import { getDevice } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { pageHref, userPastOnboarding } from "../../_shell/auth";
import { to } from "../../_shell/paths";
import { cardMedia } from "../_parts/work-card";
import { feedView } from "./_parts/inspiration-view";

const t = ru.companies.inspiration;

export const metadata: Metadata = { title: t.title };

/**
 * «Вдохновение» (встреча 31.10, п. 2; Фаза 2 — флаг `inspiration`, ADR-009 раздел 8): лента фото работ — подборка площадки
 * первой, затем новые. Открыта гостю и покупателю. Фильтры «Что ищем» и «Стиль» и «Показать ещё» — ссылки в адресе (работают
 * без JavaScript), как в v1: на компьютере списки слева, на телефоне две ленты чипов с подписями. Карточка ведёт на работу,
 * где одно главное действие — «Хочу похожее». Главного действия у ленты нет; пусто — одно в `EmptyState`. Флаг выключен —
 * экрана нет (404), пункта в профиле тоже.
 */
export default async function InspirationPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  if (!isEnabled("inspiration")) notFound();
  const params = await searchParams;
  await userPastOnboarding(pageHref("/inspiration", params));
  const filter = parseInspirationFilter(params);
  const [result, facets, device] = await Promise.all([listInspiration(filter), getCatalogFacets(), getDevice()]);
  const view = feedView(result, facets, filter);

  const results = view.empty ? (
    <Stack>
      <EmptyState title={view.empty.title} body={view.empty.body} action={view.empty.action} />
      {view.empty.reset && <TextLink href={view.empty.reset.href}>{view.empty.reset.label}</TextLink>}
    </Stack>
  ) : (
    <Stack gap="section">
      <Columns count={3}>
        {view.tiles.map((tile, index) => (
          <WorkCard
            key={tile.id}
            href={tile.href}
            title={tile.title}
            meta={tile.meta}
            byline={tile.byline}
            media={cardMedia(view.media, tile, device)}
            {...(tile.photo ? { photo: tile.photo } : {})}
            headingLevel={2}
            priority={index < (device === "desktop" ? 3 : 1)}
          />
        ))}
      </Columns>
      <p className="text-sub text-muted" aria-live="polite">
        {view.shown}
      </p>
      {view.moreHref && (
        <ButtonLink href={view.moreHref} scroll={false} variant="secondary">
          {t.more}
        </ButtonLink>
      )}
    </Stack>
  );

  const title = <PageTitle title={t.title} back={{ href: to("/"), label: ru.app.shell.nav.home }} />;
  if (device === "desktop") {
    return (
      <Stack gap="section">
        {title}
        <Sidebar
          device={device}
          aside={
            <Stack gap="section">
              <FilterList title={t.filters.type} items={view.typeChips} />
              <FilterList title={t.filters.style} items={view.styleChips} />
            </Stack>
          }
        >
          {results}
        </Sidebar>
      </Stack>
    );
  }
  return (
    <Stack gap="section">
      {title}
      <Stack>
        <Chips label={t.filters.type} caption={t.filters.type} items={view.typeChips} />
        <Chips label={t.filters.style} caption={t.filters.style} items={view.styleChips} />
      </Stack>
      {results}
    </Stack>
  );
}
