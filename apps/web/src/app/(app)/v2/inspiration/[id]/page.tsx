import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ru } from "@/i18n/ru";
import { ActionDock, ButtonLink, Card, List, ListRow, Money, PageTitle, PhotoGallery, Rating, Section, Split, Stack, StatusChip } from "@/kit";
import { getInspirationItem } from "@/modules/companies";
import { getCurrentUser } from "@/modules/identity";
import { getDevice, type Device } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { pageHref, userPastOnboarding } from "../../../_shell/auth";
import { to } from "../../../_shell/paths";
import { detailView, type DetailView } from "../_parts/inspiration-view";
import { FeatureToggle } from "./FeatureToggle";

const t = ru.companies.inspiration;
const d = t.detail;

type Props = { params: Promise<{ id: string }> };

/** Одна загрузка на HTTP-запрос: и заголовок вкладки, и страница (модуль решает, что можно показать этому человеку). */
const load = cache(async (id: string) => getInspirationItem(id, await getCurrentUser()));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if (!isEnabled("inspiration")) return { title: ru.app.shell.notFoundTitle };
  const item = await load((await params).id);
  return { title: item ? item.title : ru.app.shell.notFoundTitle };
}

/** Фото работы мозаикой (галерея на весь экран по нажатию); фото нет — строка «Нет фото». */
function Photos({ view }: { view: DetailView }) {
  if (view.photos.length === 0) return <p className="text-body text-muted">{ru.companies.noPhoto}</p>;
  return <PhotoGallery photos={view.photos} layout="mosaic" label={d.photos} />;
}

/** «Что это», «Стиль», «Где делали», «Цена от» — строками «подпись — значение». */
function Facts({ view }: { view: DetailView }) {
  return (
    <Card padded={false}>
      <List>
        {view.facts.map((fact) => (
          <ListRow key={fact.label} label={fact.label} value={fact.priceTiyn !== undefined ? <Money tiyn={fact.priceTiyn} /> : fact.value} />
        ))}
      </List>
    </Card>
  );
}

function Description({ view }: { view: DetailView }) {
  if (view.description.length === 0) return null;
  return (
    <Card>
      <Stack>
        {view.description.map((text, i) => (
          <p key={i} className="text-body whitespace-pre-line text-ink desktop:max-w-measure">
            {text}
          </p>
        ))}
      </Stack>
    </Card>
  );
}

/** Исполнитель — строка-ссылка на его профиль: подпись по режиму показа, уровень и отзывы. Контактов нет. */
function Executor({ view }: { view: DetailView }) {
  const { executor } = view;
  return (
    <Section title={d.executor}>
      <Card padded={false}>
        <List>
          <ListRow
            label={executor.label}
            href={executor.href}
            value={<Rating value={executor.rating.value} count={executor.rating.count} />}
            {...(executor.segment ? { detail: executor.segment } : {})}
          />
        </List>
      </Card>
    </Section>
  );
}

function Review({ view }: { view: DetailView }) {
  if (!view.review) return null;
  return (
    <Section title={d.review}>
      <Card>
        <figure className="m-0">
          <p className="text-sub text-ink">{view.review.ratingLabel}</p>
          {view.review.text && <blockquote className="m-0 mt-1 whitespace-pre-line text-body text-ink">{view.review.text}</blockquote>}
        </figure>
      </Card>
    </Section>
  );
}

/** Пояснение к «Хочу похожее», своя работа и подборка оператора — под содержимым, над доком. */
function Notes({ view }: { view: DetailView }) {
  return (
    <>
      {view.like && <p className="text-body text-muted">{view.like.hint}</p>}
      {view.own && <p className="text-body text-ink">{view.own}</p>}
      {view.feature && <FeatureToggle itemId={view.feature.itemId} featured={view.feature.featured} primary={view.feature.primary} />}
    </>
  );
}

function Body({ view, device }: { view: DetailView; device: Device }) {
  const marks = view.marks.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {view.marks.map((mark) => (
        <StatusChip key={mark.text} tone={mark.tone}>
          {mark.text}
        </StatusChip>
      ))}
    </div>
  );
  if (device === "desktop") {
    return (
      <Split
        stickyAside
        main={
          <Stack gap="section">
            <Photos view={view} />
            <Description view={view} />
            <Review view={view} />
          </Stack>
        }
        aside={
          <Stack gap="section">
            {marks}
            <Facts view={view} />
            <Executor view={view} />
            <Stack>
              <Notes view={view} />
              {view.like && <ButtonLink href={view.like.href}>{view.like.label}</ButtonLink>}
            </Stack>
          </Stack>
        }
      />
    );
  }
  return (
    <>
      {marks}
      <Photos view={view} />
      <Facts view={view} />
      <Description view={view} />
      <Executor view={view} />
      <Review view={view} />
      <Notes view={view} />
      {view.like && (
        <ActionDock>
          <ButtonLink href={view.like.href}>{view.like.label}</ButtonLink>
        </ActionDock>
      )}
    </>
  );
}

/**
 * Работа «Вдохновения» (флаг `inspiration`): крупные фото, тип, стиль, место, цена, описание, исполнитель (подпись по
 * режиму показа, ADR-006) и отзыв заказчика. Одно главное действие — «Хочу похожее» (мастер заявки v2 с `like`; гостя —
 * через вход и обратно); у своей работы — пояснение вместо него; оператор ведёт подборку. Телефон — одна колонка и док в
 * конце; компьютер — `Split`: слева фото и тексты, справа факты, исполнитель и кнопка. Флаг выключен или работу нельзя
 * показывать — 404.
 */
export default async function InspirationItemPage({ params }: Props) {
  if (!isEnabled("inspiration")) notFound();
  const { id } = await params;
  const user = await userPastOnboarding(pageHref(`/inspiration/${encodeURIComponent(id)}`));
  const item = await load(id);
  if (!item) notFound();
  const view = detailView(item, user !== null);
  const device = await getDevice();
  return (
    <Stack gap="section">
      <PageTitle title={view.title} back={{ href: to("/inspiration"), label: t.title }} />
      <Body view={view} device={device} />
    </Stack>
  );
}
