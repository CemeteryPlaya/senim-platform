import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { computeDealMoney } from "@/modules/payments";
import { ActionDock, ButtonLink, Card, List, ListRow, Money, PageTitle, Section, Split, Stack, TextLink } from "@/kit";
import { getTheme } from "@/kit/theme";
import { getDevice } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { userPastOnboarding } from "../_shell/auth";
import { to } from "../_shell/paths";
import { ThemeSwitch } from "../_shell/ThemeSwitch";
import { loginHref } from "../_home/links";
import { ABOUT_ANCHORS } from "./anchors";

const t = ru.app.guest.about;
const s = t.services;
const themeText = ru.app.shell.theme;

export const metadata: Metadata = { title: t.title };

/** Цена в примерах раздела «Услуги и цены»: 200 000 ₸ в тиынах. Остальные суммы считает `computeDealMoney`. */
const EXAMPLE_PRICE_TIYN = 200_000n * 100n;

/** Абзацы раздела в одной карточке. */
function Paragraphs({ items }: { items: readonly string[] }) {
  return (
    <Card>
      <Stack>
        {items.map((text) => (
          <p key={text} className="text-body text-ink">
            {text}
          </p>
        ))}
      </Stack>
    </Card>
  );
}

type Action = { href: string; label: string } | null;

/** Главное действие по роли: гость — вход покупателем, заказчик — новая заявка, остальные роли — без главного действия. */
function primaryAction(role: string | null): Action {
  if (role === null) return { href: loginHref("client"), label: t.clientAction };
  if (role === "CLIENT") return { href: to("/requests/new"), label: t.createRequest };
  return null;
}

/**
 * «О сервисе»: четыре раздела с якорями — «Услуги и цены» (что делает сервис и цена для каждой стороны с примером; ссылка
 * из подвала; единственный раздел о цене), деньги, что делать с мебелью, как стать мастером.
 * Компьютер — `Split` с прилипающей правой колонкой: оглавление (ссылки-якоря, без шевронов) и карточка с единственным
 * главным действием; внизу страницы кнопки нет. Телефон — одна колонка и `ActionDock` в конце. Вошедшему заказчику
 * действие ведёт на новую заявку, мастеру и оператору главного действия нет, и ссылка регистрации мастера им не
 * показывается. Якоря и порядок — в `anchors.ts`. Вошедший с непройденными первыми шагами — на шаг с возвратом сюда.
 * Внизу — раздел «Оформление» с переключателем темы (гостю другого места для него нет); группу называет заголовок
 * раздела, подпись группы — только для диктора.
 */
export default async function AboutPage() {
  const [user, device, theme] = await Promise.all([userPastOnboarding(to("/about")), getDevice(), getTheme()]);
  const role = user?.role ?? null;
  const action = primaryAction(role);
  const canBecomeMaster = role === null || role === "CLIENT";
  const money = computeDealMoney(EXAMPLE_PRICE_TIYN);
  const toc = [
    { id: ABOUT_ANCHORS.services, label: t.services.title },
    { id: ABOUT_ANCHORS.money, label: t.money.title },
    { id: ABOUT_ANCHORS.refusal, label: t.refusal.title },
    { id: ABOUT_ANCHORS.master, label: t.master.title },
  ];

  const aside = (
    <Stack>
      <Section title={t.tocTitle}>
        <Card padded={false}>
          <List>
            {toc.map((item) => (
              // Якорь на этой же странице: без шеврона (он про переход на другой экран).
              <ListRow key={item.id} label={item.label} href={`${to("/about")}#${item.id}`} chevron={false} />
            ))}
          </List>
        </Card>
      </Section>
      {action && (
        <Card>
          <ButtonLink href={action.href} full>
            {action.label}
          </ButtonLink>
        </Card>
      )}
    </Stack>
  );

  return (
    <Stack gap="section">
      <PageTitle title={t.title} back={{ href: to("/"), label: t.backLabel }} />
      <Split
        stickyAside={device === "desktop"}
        main={
          <Stack gap="section">
            <Section id={ABOUT_ANCHORS.services} title={s.title}>
              <Card padded={false}>
                <List>
                  {s.items.map((item) => (
                    <ListRow key={item.title} label={item.title} value={item.text} stacked />
                  ))}
                </List>
              </Card>
              <Card as="article">
                <p className="text-sub text-muted">{s.buyerLabel}</p>
                <h3 className="mt-1 text-headline text-ink">{s.buyerTitle}</h3>
                <p className="mt-1 text-body text-ink">
                  {s.buyerPrice} <Money tiyn={money.priceTiyn} /> — {s.buyerPays} <Money tiyn={money.buyerTotalTiyn} />, {s.buyerNoExtra}
                </p>
                <p className="mt-1 text-body text-muted">{s.buyerNote}</p>
              </Card>
              <Card as="article">
                <p className="text-sub text-muted">{s.masterLabel}</p>
                <h3 className="mt-1 text-headline text-ink">{s.masterTitle}</h3>
                <p className="mt-1 text-body text-ink">
                  {s.masterPrice} <Money tiyn={money.priceTiyn} /> — {s.masterGuarantee} <Money tiyn={money.guaranteeTiyn} /> —{" "}
                  {s.masterGets} <Money tiyn={money.payoutTiyn} />
                </p>
                <p className="mt-1 text-body text-muted">{s.masterNote}</p>
              </Card>
            </Section>
            <Section id={ABOUT_ANCHORS.money} title={t.money.title}>
              <Paragraphs items={t.money.paragraphs} />
            </Section>
            <Section id={ABOUT_ANCHORS.refusal} title={t.refusal.title}>
              <Paragraphs items={t.refusal.paragraphs} />
            </Section>
            <Section id={ABOUT_ANCHORS.master} title={t.master.title}>
              <Paragraphs items={isEnabled("oneRole") ? [...t.master.paragraphs, t.master.noOrders] : t.master.paragraphs} />
              {canBecomeMaster && (
                <div>
                  <TextLink href={loginHref("executor")}>{t.master.action}</TextLink>
                </div>
              )}
            </Section>
            <Section title={themeText.section}>
              <Card>
                <ThemeSwitch current={theme} legend={themeText.sectionLegend} legendHidden />
              </Card>
            </Section>
          </Stack>
        }
        aside={device === "desktop" ? aside : null}
      />
      {device === "mobile" && action && (
        <ActionDock>
          <ButtonLink href={action.href}>{action.label}</ButtonLink>
        </ActionDock>
      )}
    </Stack>
  );
}
