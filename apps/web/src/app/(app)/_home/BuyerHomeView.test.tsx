import { describe, expect, it } from "vitest";
import { formatDayMonth } from "@/features/format/format";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { count, html, text } from "@/kit/test-utils";
import type { DealListItem } from "@/modules/deal-core";
import type { Device } from "@/platform/device";
import { GuideProvider } from "../_guides/GuideContext";
import { BuyerHomeView } from "./BuyerHomeView";
import { buyerHome, type HomeDealInput, type HomeInput, type HomeRequestInput } from "./buyer-home";

const t = ru.app.buyer.home;

/** n действующих предложений (торг идёт). */
const live = (n: number) => Array.from({ length: n }, () => ({ live: true, deal: null }));

const request = (over: Partial<HomeRequestInput> = {}): HomeRequestInput => ({ id: "r1", number: 1, title: "Кухня", status: "OPEN", mode: "TENDER", offers: [], ...over });
const dealInput = (over: Partial<HomeDealInput> = {}): HomeDealInput => ({ id: "d1", title: "Кухня угловая", status: "IN_PROGRESS", hasOpenDispute: false, needsPosition: false, transferTiyn: null, paid: true, next: { action: "waitReady", mine: false }, ...over });

const listItem = (over: Partial<DealListItem> = {}): DealListItem => ({
  id: "d1",
  number: 1,
  title: "Кухня угловая",
  status: "IN_PROGRESS",
  paymentProvider: "MOCK",
  priceTiyn: 120_000_000n,
  estimate: { party: "CLIENT", priceTiyn: 120_000_000n, extraTiyn: 2_400_000n, totalTiyn: 122_400_000n },
  money: { kind: "protected", amountTiyn: 122_400_000n, reservedAt: new Date("2026-11-01T10:00:00Z"), operationRef: null, bankBalanceTiyn: 122_400_000n, isTest: true },
  hasOpenDispute: false,
  needsPosition: false,
  executorLabel: "Исполнитель №3",
  updatedAt: new Date("2026-11-02T10:00:00Z"),
  myRole: "CLIENT",
  ...over,
});

/** «Сейчас» карточки, когда мастер опаздывает: те же слова, что на экране сделки. */
const late = (over: Partial<HomeDealInput>) => text(<BuyerHomeView view={buyerHome({ deals: [dealInput(over)], requests: [] }, "2026-12-24")} name="Иван" deal={listItem()} device="mobile" />).replace(/\s+/g, " ");

function render(input: HomeInput, device: Device, deal: DealListItem | null = null, name: string | null = "Иван") {
  return html(<BuyerHomeView view={buyerHome(input)} name={name} deal={deal} device={device} />);
}

/** Видимый текст (крупная сумма героя — Money large: знак «₸» отдельным <span>), пробелы сведены. */
function shown(input: HomeInput, device: Device, deal: DealListItem | null = null) {
  return text(<BuyerHomeView view={buyerHome(input)} name="Иван" deal={deal} device={device} />).replace(/\s+/g, " ");
}

const primaryOf = (out: string) => out.match(/<a [^>]*data-primary-action[^>]*>([^<]*)<\/a>/);

const SCREENS: { name: string; input: HomeInput; deal?: DealListItem; label: string | null; href?: string }[] = [
  { name: "новый человек", input: { deals: [], requests: [] }, label: "Заказать мебель", href: "/requests/new" },
  { name: "черновик", input: { deals: [], requests: [request({ id: "dr", status: "DRAFT" })] }, label: "Продолжить заявку", href: "/requests/new?draft=dr" },
  { name: "заявка ждёт предложений", input: { deals: [], requests: [request()] }, label: null },
  { name: "заявка с предложениями", input: { deals: [], requests: [request({ offers: live(2) })] }, label: "Посмотреть предложения", href: "/requests/r1" },
  { name: "сделка ждёт оплаты", input: { deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [] }, deal: listItem({ status: "CREATED", money: { kind: "awaiting", payment: "none", bankBalanceTiyn: 0n, isTest: false } }), label: "Оплатить заказ", href: "/deals/d1" },
  { name: "сделка идёт, ждём мастера", input: { deals: [dealInput()], requests: [] }, deal: listItem(), label: null },
  { name: "открытый спор", input: { deals: [dealInput({ hasOpenDispute: true, next: { action: "waitDispute", mine: false } })], requests: [] }, deal: listItem({ hasOpenDispute: true }), label: null },
  { name: "спор ждёт моей позиции", input: { deals: [dealInput({ hasOpenDispute: true, needsPosition: true, next: { action: "waitDispute", mine: false } })], requests: [] }, deal: listItem({ hasOpenDispute: true, needsPosition: true }), label: ru.app.deal.card.now.dispute.position, href: "/deals/d1/dispute" },
  { name: "мебель сдана, ждёт приёмки", input: { deals: [dealInput({ status: "READY", next: { action: "signAct", mine: true } })], requests: [] }, deal: listItem({ status: "READY" }), label: "Принять мебель", href: "/deals/d1" },
];

describe("мастер опаздывает: главная говорит то же, что сделка", () => {
  const card = ru.app.deal.card.now;

  it("не начал: когда внесены деньги, что можно сделать, ссылка в сделку — без «ничего не требуется»", () => {
    const paidAt = new Date("2026-12-14T09:00:00+05:00");
    const out = late({ status: "PAID_HOLD", next: { action: "waitStart", mine: false }, paidAt });
    expect(out).toContain(card.waitStart.lateTitle);
    expect(out).toContain(card.waitStart.late(formatDayMonth(paidAt)));
    expect(out).toContain(t.now.unknown.link);
    expect(out).not.toContain(t.now.waiting.body);
  });

  it("срок прошёл: какой был срок и что спросить", () => {
    const plannedReadyAt = new Date("2026-12-21T09:00:00+05:00");
    const out = late({ plannedReadyAt });
    expect(out).toContain(card.waitReady.overdueWrite(formatDayMonth(plannedReadyAt)));
    expect(out).toContain(t.now.unknown.link);
    expect(out).not.toContain(t.now.waiting.body);
  });
});

describe.each(["mobile", "desktop"] as const)("главная покупателя (%s)", (device) => {
  it.each(SCREENS)("$name: один h1, не больше одного главного действия, подпись и адрес", ({ input, deal, label, href }) => {
    const out = render(input, device, deal ?? null);
    expect(count(out, "<h1")).toBe(1);
    expect(count(out, "data-primary-action")).toBe(label ? 1 : 0);
    if (label) {
      const primary = primaryOf(out);
      expect(primary?.[1]).toBe(label);
      if (href) expect(primary?.[0]).toContain(`href="${href}"`);
    }
  });

  it("заголовок — приветствие по имени; без имени — просто «Здравствуйте»", () => {
    expect(render({ deals: [], requests: [] }, device).match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe("Здравствуйте, Иван");
    expect(render({ deals: [], requests: [] }, device, null, null).match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe("Здравствуйте");
  });

  it("пустое состояние: «Сейчас» — «Закажите мебель», отдельной карточки пустого списка и второй кнопки нет", () => {
    const out = render({ deals: [], requests: [] }, device);
    expect(out).toContain(`>${t.now.order.title}</h2>`);
    expect(out).not.toContain(t.requests.section);
    expect(out).not.toContain(t.deal.section);
    expect(count(out, "data-primary-action")).toBe(1);
  });

  it("новый человек: «Сейчас» — первой карточкой, «Первые шаги» под ней; ссылок у шагов нет; формулировки не повторяются", () => {
    const out = render({ deals: [], requests: [] }, device);
    expect(out).toContain(ru.app.kit.firstSteps.left(4));
    for (const label of [t.steps.profile, t.steps.order, t.steps.master, t.steps.sign, t.steps.pay]) expect(out).toContain(label);
    expect(out.indexOf(t.now.order.title)).toBeLessThan(out.indexOf(ru.app.kit.firstSteps.left(4)));
    // Текущий шаг — не ссылка: главное действие одно, у «Сейчас».
    expect(out).not.toMatch(/<li><a [^>]*href="\/requests/);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(t.now.order.title).not.toBe(t.steps.order);
  });

  it("после оплаты первых шагов нет", () => {
    const out = render({ deals: [dealInput()], requests: [] }, device, listItem());
    expect(out).not.toContain(ru.app.kit.firstSteps.progressLabel);
  });

  it("справа или в конце — «Помощь»", () => {
    const out = render({ deals: [], requests: [] }, device);
    expect(out).toContain(ru.app.kit.help.title);
  });

  it("в «Помощи» первая строка — «Подсказки и знакомство с сервисом» (открывает лист «Как это работает»), вопроса how нет", () => {
    const out = html(
      <GuideProvider role="CLIENT" device={device} owner="user-a">
        <BuyerHomeView view={buyerHome({ deals: [], requests: [] })} name="Иван" deal={null} device={device} />
      </GuideProvider>,
    );
    // Блок «Помощь» — до конца его раздела (док телефона ниже несёт свою цель home-primary).
    const from = out.indexOf(ru.app.kit.help.title);
    const help = out.slice(from, out.indexOf("</section>", from));
    expect(help).toContain(ru.app.guides.helpItem);
    expect(help.indexOf(ru.app.guides.helpItem)).toBeLessThan(help.indexOf('href="/help#price"'));
    expect(out).not.toContain('href="/help#how"');
    // Пункт открывает лист, а не ведёт на /help; цель подсказки how-it-works — только у кнопки оболочки.
    expect(help).toContain('aria-haspopup="dialog"');
    expect(help).not.toContain("data-guide");
  });

  it("карточка-герой сделки: название ссылкой, ход, сумма под защитой из данных крупно; пометок «тестовый» нет", () => {
    const out = render({ deals: [dealInput()], requests: [] }, device, listItem());
    expect(count(out, 'data-card="hero"')).toBe(1);
    expect(out).toContain(">Кухня угловая</a>");
    expect(out).toContain('href="/deals/d1"');
    // Статус называет «Сейчас» (заголовок карточки), плашки в герое нет — заголовок, плашка и кнопка не повторяют одно и то же.
    expect(out).toContain(`>${t.now.waiting.waitReady}</h2>`);
    expect(out).not.toContain("data-status-chip");
    // Компактно: одна строка хода и полоса, а не пять шагов; полный ход — на экране сделки.
    expect(out).toContain(ru.app.deal.stepCaption(2, 5, ru.app.deal.steps[1]));
    expect(out).toContain('role="progressbar"');
    expect(out).not.toContain("<ol");
    // Сумма — герой карточки: 40 px, знак «₸» меньше (Money large).
    expect(out).toContain("text-display-amount");
    expect(out).toContain("data-currency");
    expect(shown({ deals: [dealInput()], requests: [] }, device, listItem())).toContain("1 224 000 ₸");
    expect(out).toContain(ru.common.home.client.inBank);
    expect(out).not.toMatch(/тестов|демо|комисси|эскроу|платформ/i);
  });

  it("сумма: до оплаты «к оплате», после — «в банке под защитой»; оба раза из журнала", () => {
    const wait = shown({ deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [] }, device, listItem({ status: "CREATED", money: { kind: "awaiting", payment: "none", bankBalanceTiyn: 0n, isTest: false } }));
    expect(wait).toContain("1 224 000 ₸ к оплате");
    const paid = shown({ deals: [dealInput()], requests: [] }, device, listItem());
    expect(paid).toContain("1 224 000 ₸ в банке под защитой");
  });

  it("ждёт моей оплаты: «Сейчас» — «Оплатите заказ», одна кнопка; без повтора статуса плашкой", () => {
    const pay = render({ deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [] }, device, listItem({ status: "CREATED" }));
    expect(pay).toContain(`>${t.now.pay.title}</h2>`);
    expect(count(pay, "data-primary-action")).toBe(1);
    expect(count(pay, t.now.pay.title)).toBe(1);
    expect(pay).not.toContain("data-status-chip");
  });

  it("спор: вместо шкалы строка, «Сейчас» — «Открыт спор», главной кнопки нет", () => {
    const out = render({ deals: [dealInput({ hasOpenDispute: true, next: { action: "waitDispute", mine: false } })], requests: [] }, device, listItem({ hasOpenDispute: true }));
    expect(out).toContain(t.deal.stopped.dispute);
    expect(out).toContain(`>${t.now.dispute.title}</h2>`);
    expect(count(out, "data-primary-action")).toBe(0);
    // Ссылка под «Сейчас» — в сделку, а не «Открыть заявку».
    expect(out).toContain(t.now.unknown.link);
    expect(out).not.toContain(t.now.requestWaiting.link);
    // «Приостановлена», а не «остановлена»: те же слова, что на экране сделки.
    expect(t.deal.stopped.dispute).toContain("приостановлена");
  });

  it("мастер открыл спор и ждут моей позиции: «Сейчас» говорит то же, что кнопка, а не «ждите решения»", () => {
    const out = shown({ deals: [dealInput({ hasOpenDispute: true, needsPosition: true, next: { action: "waitDispute", mine: false } })], requests: [] }, device, listItem({ hasOpenDispute: true, needsPosition: true }));
    expect(out).toContain("Мастер открыл спор");
    expect(out).toContain("Расскажите оператору, как было");
    expect(out).toContain(ru.app.deal.card.now.dispute.position);
    expect(out).not.toContain(t.now.dispute.body);
  });

  it("запрошен перевод: слова экрана сделки с суммой, ссылка в сделку, без «От вас ничего не требуется» и «Банк подтверждает оплату»", () => {
    const wait = { status: "CREATED" as const, paid: false, next: { action: "waitPaymentConfirmation" as const, mine: false } };
    const item = listItem({ status: "CREATED", paymentProvider: "MANUAL" });
    const out = shown({ deals: [dealInput({ ...wait, transferTiyn: 58_000_000n })], requests: [] }, device, item);
    expect(out).toContain(ru.app.deal.card.now.payTransfer.title(formatMoney(58_000_000n)).replace(/\s+/g, " "));
    expect(out).toContain(t.now.unknown.link);
    expect(out).not.toContain(t.now.waiting.body);
    expect(out).not.toContain(t.now.waiting.waitPaymentConfirmation);
    // Онлайн-оплата: подтверждает банк, от человека ничего не нужно.
    const online = shown({ deals: [dealInput(wait)], requests: [] }, device, listItem({ status: "CREATED" }));
    expect(online).toContain(t.now.waiting.waitPaymentConfirmation);
    expect(online).toContain(t.now.waiting.body);
  });

  it("заявка одному мастеру: «Ждём ответа мастера», а не текст заявки на всех мастеров", () => {
    const out = shown({ deals: [], requests: [request({ mode: "DIRECT" })] }, device);
    const direct = ru.app.requestCard.now.waitingDirect;
    expect(out).toContain(direct.title);
    // «Здесь» — слово экрана заявки: на главной предложение не появится.
    expect(out).toContain("Предложение появится во вкладке «Заявки»");
    expect(out).not.toContain("появится здесь");
    expect(out).not.toContain(t.now.requestWaiting.title);
    expect(out).not.toContain(t.now.requestWaiting.body);
  });

  it("заявка ждёт предложений: сказано только известное — просмотры нигде не записываются", () => {
    const out = shown({ deals: [], requests: [request()] }, device);
    expect(out).toContain("Заявка опубликована. Предложений пока нет.");
    expect(out).not.toMatch(/смотрят/i);
  });

  it("черновик: обещаем только пройденные шаги (незаконченный живёт лишь в этой вкладке)", () => {
    expect(shown({ deals: [], requests: [request({ status: "DRAFT" })] }, device)).toContain("Заполненные шаги сохранены.");
  });

  it("обложка героя — фото отчёта, если передано; на нём шаг на стекле поверх затемнения; без фото — без обложки", () => {
    const cover = { src: "/stand-photos/kitchen.webp", alt: "Корпуса собраны: фото 1" };
    const out = html(<BuyerHomeView view={buyerHome({ deals: [dealInput()], requests: [] })} name="Иван" deal={listItem()} cover={cover} device={device} />);
    expect(out).toContain('alt="Корпуса собраны: фото 1"');
    expect(out).toContain("scrim-photo");
    expect(out).toMatch(/glass-clear[^>]*>Шаг 2 из 5/);
    // Шаг — один раз: на фото, а не ещё строкой под ним.
    expect(count(out, ru.app.deal.stepCaption(2, 5, ru.app.deal.steps[1]))).toBe(1);
    expect(render({ deals: [dealInput()], requests: [] }, device, listItem())).not.toContain("<img");
  });

  it("у текущей сделки нет фото — второй карточкой сделка «в работе» с обложкой: без «Сейчас» и без второго главного действия", () => {
    const current = listItem({ id: "d0", title: "Прихожая", status: "CREATED", money: { kind: "awaiting", payment: "none", bankBalanceTiyn: 0n, isTest: true } });
    const inWork = { deal: listItem({ id: "d6", title: "Кухня" }), cover: { src: "/f/report.webp", alt: "Корпуса собраны: фото 1" } };
    const input = { deals: [dealInput({ id: "d0", title: "Прихожая", status: "CREATED", paid: false, next: { action: "signContract", mine: true } }), dealInput({ id: "d6", title: "Кухня" })], requests: [] };
    const out = html(<BuyerHomeView view={buyerHome(input)} name="Иван" deal={current} inWork={inWork} device={device} />);
    expect(out).toContain('alt="Корпуса собраны: фото 1"');
    expect(out).toMatch(/glass-clear[^>]*>Шаг 2 из 5/);
    // Вторая карточка — после первой, ссылка «Открыть сделку» обычная (не главное действие); главное действие одно.
    expect(out.indexOf('href="/deals/d6"')).toBeGreaterThan(out.indexOf('href="/deals/d0"'));
    expect(out).toMatch(new RegExp(`<a [^>]*href="/deals/d6"[^>]*>${ru.app.buyer.home.now.unknown.link}<svg`));
    const alone = html(<BuyerHomeView view={buyerHome(input)} name="Иван" deal={current} device={device} />);
    expect(count(alone, "data-primary-action")).toBe(1);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(count(out, `>${ru.app.kit.nowNext.now}<`)).toBe(1);
  });

  it("заявка со сделкой (CONTRACTING) в «Мои заявки» не повторяется", () => {
    const out = render(
      { deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [request({ id: "c", number: 17, title: "Прихожая", status: "CONTRACTING", offers: live(2) })] },
      device,
      listItem({ status: "CREATED" }),
    );
    expect(out).not.toContain("Прихожая");
    expect(out).not.toContain(t.requests.section);
  });

  it("«что дальше» неизвестно: нет фразы «ничего не требуется», есть «Открыть сделку»", () => {
    const out = render({ deals: [dealInput({ next: null })], requests: [] }, device, listItem());
    expect(out).toContain(t.now.unknown.body);
    expect(out).toContain(t.now.unknown.link);
    expect(out).not.toContain(t.now.waiting.body);
    expect(count(out, "data-primary-action")).toBe(0);
  });

  it("известный чужой ход: «От вас ничего не требуется»", () => {
    expect(render({ deals: [dealInput()], requests: [] }, device, listItem())).toContain(t.now.waiting.body);
  });

  it("первый шаг — «Оферта и оплата» и до подписи, и после (как на шкале карточки); плашка называет шаг", () => {
    const out = render({ deals: [dealInput({ status: "CREATED", paid: false, next: { action: "signContract", mine: true } })], requests: [] }, device, listItem({ status: "CREATED" }));
    expect(out).toContain(ru.app.deal.stepCaption(1, 5, "Оферта и оплата"));
    expect(out).toContain(ru.app.deal.status.signOffer);
    const after = render({ deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [] }, device, listItem({ status: "CREATED" }));
    expect(after).toContain(ru.app.deal.stepCaption(1, 5, "Оферта и оплата"));
    expect(after).toContain(ru.app.deal.status.pay);
  });

  it("заявка CLOSED (сделка создана) в «Мои заявки» не показывается", () => {
    const out = render({ deals: [dealInput()], requests: [request({ id: "z", number: 3, title: "Шкаф", status: "CLOSED" })] }, device, listItem());
    expect(out).not.toContain("Шкаф");
  });

  it("«Все сделки · N» — только когда идущих сделок больше, чем карточек на главной", () => {
    const two = { deals: [dealInput(), dealInput({ id: "d2" })], requests: [] };
    const out = render(two, device, listItem());
    expect(out).toMatch(new RegExp(`<a [^>]*href="/deals"[^>]*>${t.deal.all(2)}`));
    expect(t.deal.all(2)).toBe("Все сделки · 2");
    // Ссылка — после карточек сделок и до первых шагов и заявок.
    expect(out.indexOf('href="/deals"')).toBeGreaterThan(out.indexOf('data-card="hero"'));
    // Обе сделки на экране (вторая карточка — с фото) или сделка одна: ссылка не нужна.
    const inWork = { deal: listItem({ id: "d2" }), cover: { src: "/f/report.webp", alt: "Фото 1" } };
    expect(html(<BuyerHomeView view={buyerHome(two)} name="Иван" deal={listItem()} inWork={inWork} device={device} />)).not.toContain('href="/deals"');
    expect(render({ deals: [dealInput(), dealInput({ id: "done", status: "SPLIT_PAYOUT", next: { action: "done", mine: false } })], requests: [] }, device, listItem())).not.toContain('href="/deals"');
  });

  it("заявки: название без «Заявка №», статус и число предложений; «Все» в строке заголовка; заявка из «Сейчас» не повторяется", () => {
    const out = render(
      { deals: [dealInput()], requests: [request({ id: "a", number: 4, title: "Шкаф", offers: live(3) }), request({ id: "dr", number: 5, title: "Прихожая", status: "DRAFT" })] },
      device,
      listItem(),
    );
    expect(out).toContain(">Шкаф</span>");
    expect(out).not.toContain(ru.requests.requestTitle(4, "Шкаф"));
    // Плашка в строке — коротко, число предложений — рядом с ней.
    expect(out).toContain(`>${ru.app.requests.state.chooseShort}<`);
    expect(out).toContain(ru.app.requests.list.offers(3));
    expect(out).toContain(`>${ru.app.requests.state.draft}<`);
    expect(out).not.toMatch(/отклик/i);
    expect(out).toContain('href="/requests/new?draft=dr"');
    // «Все» — в строке заголовка «Мои заявки» (до карточки), для диктора — «Все заявки».
    expect(out).toMatch(new RegExp(`>${t.requests.section}</h2><a [^>]*href="/requests"[^>]*><span aria-hidden="true">${t.requests.allShort}</span><span class="sr-only">${t.requests.all}</span>`));
    // Предложения по заявке «a» — в карточке списка, а не в «Сейчас» (сделка важнее).
    expect(out).toContain(`>${t.now.waiting.waitReady}</h2>`);
  });

  it("ожидание заявки: «Сейчас» с ссылкой на заявку, списка нет, главной кнопки нет", () => {
    const out = render({ deals: [], requests: [request({ number: 9, title: "Кухня" })] }, device);
    expect(out).toContain(`>${t.now.requestWaiting.title}</h2>`);
    expect(out).toContain(ru.requests.requestTitle(9, "Кухня"));
    expect(out).toContain(t.now.requestWaiting.link);
    // Где искать предложения — как на экране заявки; об уведомлении не обещаем.
    expect(out).toContain("Предложения появятся во вкладке «Заявки»");
    expect(out).not.toContain("придёт уведомление");
    expect(out).not.toContain(t.requests.section);
    expect(count(out, "data-primary-action")).toBe(0);
  });
});

describe("главная покупателя: устройства", () => {
  it("телефон: действие в доке — последний ребёнок корневой колонки, после «Помощи»", () => {
    const out = render({ deals: [], requests: [] }, "mobile");
    expect(count(out, "data-action-dock")).toBe(1);
    expect(out.indexOf("data-action-dock")).toBeGreaterThan(out.indexOf(ru.app.kit.help.title));
    expect(out.trimEnd().endsWith("</div></div>")).toBe(true);
  });

  it("компьютер: действие под «Сейчас», в основной колонке (до «Помощи»)", () => {
    const out = render({ deals: [], requests: [] }, "desktop");
    expect(count(out, "data-action-dock")).toBe(1);
    expect(out.indexOf("data-action-dock")).toBeGreaterThan(out.indexOf(`>${t.now.order.title}</h2>`));
    expect(out.indexOf("data-action-dock")).toBeLessThan(out.indexOf(ru.app.kit.help.title));
  });

  it("компьютер — одна колонка 760 px по центру: без пустой правой колонки, «Помощь» — внизу, кнопка — внутри героя", () => {
    const out = render({ deals: [dealInput({ status: "CREATED", paid: false, next: { action: "pay", mine: true } })], requests: [] }, "desktop", listItem({ status: "CREATED" }));
    expect(out).toMatch(/^<div class="[^"]*desktop:max-w-home/);
    expect(out).not.toContain("grid-cols-split");
    expect(out.indexOf(ru.app.kit.help.title)).toBeGreaterThan(out.indexOf('data-card="hero"'));
    const hero = out.slice(out.indexOf('data-card="hero"'), out.indexOf("</section>", out.indexOf('data-card="hero"')));
    expect(hero).toContain("data-primary-action");
  });

  it("разделы через 24/32 px, карточки группы — через 12 px", () => {
    const out = render({ deals: [], requests: [] }, "desktop");
    expect(out).toMatch(/^<div class="[^"]*gap-stack-section/);
    expect(out).toContain("gap-stack-group");
  });
});

describe.each(["mobile", "desktop"] as const)("главная покупателя: цели подсказок (%s)", (device) => {
  const target = (out: string, name: string) => count(out, `data-guide="${name}"`);

  it("главная кнопка экрана — цель home-primary (на самой кнопке); без главной кнопки цели нет", () => {
    const out = render({ deals: [], requests: [] }, device);
    expect(target(out, "home-primary")).toBe(1);
    expect(out).toMatch(/<a [^>]*data-guide="home-primary"[^>]*data-primary-action|<a [^>]*data-primary-action[^>]*data-guide="home-primary"/);
    expect(target(render({ deals: [], requests: [request()] }, device), "home-primary")).toBe(0);
  });

  it("«Первые шаги» — цель first-steps, пока список виден; после оплаты цели нет", () => {
    const out = render({ deals: [], requests: [] }, device);
    expect(target(out, "first-steps")).toBe(1);
    const block = out.slice(out.indexOf('data-guide="first-steps"'));
    expect(block.indexOf(t.steps.order)).toBeGreaterThan(-1);
    expect(target(render({ deals: [dealInput()], requests: [] }, device, listItem()), "first-steps")).toBe(0);
  });
});
