import { ACTIVE_DEAL } from "@/features/deal-progress/active-deal";
import { isFreshIncoming } from "@/features/executor-requests/incoming";
import { ru } from "@/i18n/ru";
import { getExecutorFinance, listDeals, monthOf, nextStepsOf, type NextStep } from "@/modules/deal-core";
import { nameOf, type CurrentUser } from "@/modules/identity";
import { getNegotiation, listIncomingRequests, listMyOffers } from "@/modules/requests";
import type { Device } from "@/platform/device";
import { isEnabled } from "@/platform/features";
import { logger } from "@/platform/logger";
import { GuideMount } from "../_guides/GuideMount";
import { pendingMilestones } from "../_guides/milestones";
import { guideProps } from "../_guides/screen";
import type { MasterStatus } from "../_shell/auth";
import { to } from "../_shell/paths";
import { dealCover } from "../_parts/deal-cover";
import { consentMissingOf } from "../_parts/pay-waits";
import { readForMaster } from "../executor/_parts/approved";
import { MasterGate } from "../executor/_parts/MasterGate";
import { readinessInput } from "../executor/_parts/readiness";
import { READINESS_MARK, readinessSeen, readinessView } from "../executor/_parts/readiness-view";
import { MasterHomeView, type MasterHomeData } from "./MasterHomeView";
import { masterHome, masterReadiness, profileReady, shownDeals, SHOWN_REQUESTS, type MasterCounterInput, type MasterHomeInput } from "./master-home";

/** Сколько отправленных предложений проверяем на встречную цену покупателя (свежие первыми): чтение — по одному на каждое. */
const COUNTER_CHECKED = 8;

type MyOffers = Awaited<ReturnType<typeof listMyOffers>>;

/** Встречные цены покупателя по моим отправленным предложениям: торг идёт, открытое предложение — покупателя. */
async function countersOf(user: CurrentUser, all: MyOffers): Promise<MasterCounterInput[]> {
  const offers = all.filter((o) => o.status === "SENT").slice(0, COUNTER_CHECKED);
  const states = await Promise.all(
    offers.map((o) =>
      getNegotiation(user, { offerId: o.id }).catch((error: unknown) => {
        // Сбой чтения торга не роняет главную: предложение просто не попадёт в «Сейчас».
        logger.warn("home negotiation failed", { offerId: o.id, error });
        return null;
      }),
    ),
  );
  return offers.flatMap((o, index) => {
    const open = states[index]?.open;
    return open && open.party === "CLIENT" ? [{ requestId: o.requestId, requestTitle: ru.requests.requestTitle(o.number, o.title), amountTiyn: open.amountTiyn }] : [];
  });
}

/**
 * Главная одобренного мастера. Данные читает здесь (страница не знает про модули), показ — в `MasterHomeView`. «Что дальше»
 * по сделкам — из лёгкого `nextStepsOf` (то же правило, что на экране сделки). Документы и счёт (identity) и свои
 * предложения (`listMyOffers`) читаются по одному разу: их берут и «Сейчас», и встречные цены, и готовность профиля
 * (`readinessInput`, спека 2026-12-15, §4.5). Подсказки: знакомство мастера (только здесь — у одобренного, R6), сценарий
 * `master-home` и «Готово» («Первая оплата за работу», «Профиль готов» — только при готовности 100%). Нет одобрения — экран
 * статуса.
 */
export async function MasterHome({ user, status, device }: { user: CurrentUser; status: MasterStatus; device: Device }) {
  const read = await readForMaster(user, status, async () => {
    const offers = listMyOffers(user);
    const readiness = readinessInput(user, { offers });
    const [incoming, allDeals, finance, counters, ready, guides] = await Promise.all([
      listIncomingRequests(user),
      listDeals(user),
      getExecutorFinance(user),
      offers.then((all) => countersOf(user, all)),
      readiness,
      guideProps(user, {
        device,
        scenario: "master-home",
        intro: true,
        keep: [READINESS_MARK],
        milestones: async (state) => pendingMilestones(user, state, { role: "EXECUTOR", profileReady: profileReady(await readiness) }),
      }),
    ]);
    return { incoming, allDeals, finance, counters, ready, guides };
  });
  const name = nameOf(user);
  if ("gate" in read) {
    // Неодобренного мастера `/` направляет на регистрацию; сюда — только гонка: сессия говорит «одобрен», база — уже нет.
    return <MasterGate status={read.gate} title={ru.app.masterRequests.home.title(name)} device={device} />;
  }

  const { incoming, allDeals, finance, counters, ready, guides } = read.data;
  const mine = allDeals.filter((d) => d.myRole === "EXECUTOR");
  const running = mine.filter((d) => ACTIVE_DEAL.has(d.status));
  const nexts = await nextStepsOf(
    user,
    running.map((d) => d.id),
  ).catch((error: unknown) => {
    // Сбой чтения не роняет главную: сделка покажется без подсказки «что дальше».
    logger.warn("home next steps failed", { error });
    return new Map<string, NextStep>();
  });
  const missing = await consentMissingOf(user, nexts);
  const fresh = incoming.filter(isFreshIncoming);
  const input: MasterHomeInput = {
    deals: mine.map((d) => ({ id: d.id, title: d.title, status: d.status, hasOpenDispute: d.hasOpenDispute, next: nexts.get(d.id) ?? null, consentMissing: missing.has(d.id) })),
    counters,
    freshCount: fresh.length,
    docs: ready.docs,
  };
  const view = masterHome(input);
  // Готовность — с главным действием экрана: следующий шаг, на который уже ведёт кнопка, без ссылки (действие одно).
  const readiness = masterReadiness({ ...ready, primaryHref: view.primary?.href ?? null });

  const { shown, more } = shownDeals(running, view.now.deal?.id ?? null);
  const month = monthOf(new Date());
  // Обложка карточки-героя — последнее фото отчёта хода работ сделки из «Сейчас» (если есть).
  const cover = view.now.deal ? await dealCover(user, view.now.deal) : null;
  const data: MasterHomeData = {
    view,
    // На 100% блока нет (§4.5).
    readiness: readiness && readiness.percent < 100 ? readinessView(readiness) : null,
    readinessSeen: readinessSeen(guides),
    deals: shown.map((d) => ({ item: d, next: nexts.get(d.id) ?? null, consentMissing: missing.has(d.id) })),
    moreDeals: more,
    fresh: fresh.slice(0, SHOWN_REQUESTS),
    stats: { fresh: fresh.length, earnedTiyn: finance.months.find((m) => m.month === month)?.receivedTiyn ?? 0n },
    cover,
    // Замеры до оферты — за флагом preContractFlows, как в v1 (ссылка на главной мастера).
    measurementsHref: isEnabled("preContractFlows") ? to("/executor/measurements") : null,
  };
  return (
    <>
      <MasterHomeView data={data} name={name} device={device} />
      {guides && <GuideMount {...guides} />}
    </>
  );
}
