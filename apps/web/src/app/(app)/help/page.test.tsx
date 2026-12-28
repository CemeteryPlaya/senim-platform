import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { count, html } from "@/kit/test-utils";
import { HELP_ANCHORS, MASTER_HELP_ANCHORS } from "./anchors";

const h = vi.hoisted(() => ({ guest: true, role: "CLIENT" as "CLIENT" | "EXECUTOR", chosen: null as "CLIENT" | "EXECUTOR" | null, device: "desktop" as "mobile" | "desktop" }));

// Барьер первых шагов проверяет onboarding-gate.test.tsx; здесь гость или вошедший, прошедший их.
vi.mock("../_shell/auth", () => ({ userPastOnboarding: async () => (h.guest ? null : { role: h.role, executor: null }) }));
vi.mock("../_shell/role-cookie", () => ({ recallRole: async () => h.chosen }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));

const { default: HelpPage } = await import("./page");
const t = ru.app.profile.help;
const render = async () => html(await HelpPage());

beforeEach(() => {
  h.guest = true;
  h.role = "CLIENT";
  h.chosen = null;
  h.device = "desktop";
});

describe("/help", () => {
  it.each(["mobile", "desktop"] as const)("%s: один h1, «Назад: Главная», без главного действия, каждый раздел с якорем", async (device) => {
    h.device = device;
    const out = await render();
    expect(count(out, "<h1")).toBe(1);
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(t.title);
    expect(count(out, "data-primary-action")).toBe(0);
    expect(out).toContain('href="/"');
    const ids = [...out.matchAll(/<h2 id="([a-z-]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(Object.values(HELP_ANCHORS));
  });

  it("открыта и гостю, и вошедшему", async () => {
    expect(await render()).toContain(t.how.title);
    h.guest = false;
    expect(await render()).toContain(t.how.title);
  });

  it("оглавление ведёт на якоря этой страницы: на компьютере справа, на телефоне сверху перед первой секцией; один раз", async () => {
    for (const device of ["desktop", "mobile"] as const) {
      h.device = device;
      const out = await render();
      for (const id of Object.values(HELP_ANCHORS)) expect(count(out, `href="/help#${id}"`)).toBe(1);
      const toc = out.indexOf(`>${t.tocTitle}</h2>`);
      const first = out.indexOf(`<h2 id="${HELP_ANCHORS.how}"`);
      expect(toc).toBeGreaterThan(-1);
      // Телефон: заголовок оглавления — только для диктора.
      const tocTag = out.slice(out.lastIndexOf("<h2", toc), toc);
      expect(tocTag.includes('class="sr-only"')).toBe(device === "mobile");
      // Телефон: оглавление раньше первой секции; компьютер: справа, то есть в разметке после основной колонки.
      expect(device === "mobile" ? toc < first : toc > first).toBe(true);
    }
  });

  it("основной текст секций — 17 px (text-body), не мельче", async () => {
    const out = await render();
    expect(out).toContain('class="text-body text-ink"');
    expect(out).not.toMatch(/class="text-(sub|small)[^"]*"[^>]*>Деньги лежат/);
  });

  it("без подзаголовка; поддержка — заголовок-вопрос и одна ссылка, в оглавлении — «Написать в поддержку»", async () => {
    const out = await render();
    expect(out).not.toContain("Короткие ответы");
    expect(out).toContain(`>${t.support.title}</h2>`);
    expect(count(out, `>${t.support.action}`)).toBe(2);
    expect(t.support.tocLabel).toBe(t.support.action);
    expect(out).not.toContain("ответим на почту");
  });

  it("цена — одной фразой «без доплат», без примера «200 000 = 200 000»", async () => {
    const out = await render();
    expect(out).toContain(`>${t.price.intro}</p>`);
    expect(t.price.intro).toContain("без доплат");
    expect(out).not.toContain(formatMoney(20_000_000n));
  });

  it("поддержка — адрес из конфига бренда; деньги не проходят через счета сервиса; слов «комиссия» и «эскроу» нет", async () => {
    const out = await render();
    expect(out).toContain('href="mailto:');
    expect(out).toContain(t.money.paragraphs[0]);
    expect(t.money.paragraphs[0]).toContain("не проходят через счета сервиса");
    expect(out.toLowerCase()).not.toMatch(/комисси|эскроу|платформ|демо|тестов|отклик/);
    expect(out).toContain(ru.app.profile.help.price.intro);
    // Где кончается защита: оплата напрямую — вне сделки.
    expect(out).toContain("Деньги, переведённые мастеру напрямую, не под защитой");
    expect(out).not.toMatch(/Защита сделки|2\s?%/);
  });

  it("оплата — вся сумма до начала работ; без акта деньги уходят мастеру только по решению оператора", async () => {
    const out = await render();
    expect(out).toContain("Всю сумму — один раз, до начала работ.");
    expect(out).toContain("Оплатите всю цену заказа — до начала работ.");
    expect(out).toContain("Без акта деньги уходят мастеру, только если так решил оператор по спору.");
  });

  it("недостатки: сначала написать мастеру, спор — если ответа нет; передумали — раздел об отмене назван так же, как на странице", async () => {
    const [first, second, third] = t.notFit.paragraphs;
    expect(first).toBe("Не подписывайте акт и сфотографируйте, что не так.");
    expect(second).toMatch(/напишите мастеру в чате сделки\. Если ответа нет, откройте спор\./);
    expect(third).toContain("пока акт не подписали вы и мастер");
    expect(t.notFit.paragraphs.at(-1)).toContain(`«${t.cancel.title}»`);
  });

  it("слова «Помощи» — как на экранах: строка гарантии, раздел документов, отмена заявки за тремя точками", async () => {
    const card = ru.app.deal.card;
    expect(t.broken.paragraphs[0]).toContain(`раздел «${card.order.section}», строка «${card.order.warranty}»`);
    expect(t.broken.paragraphs[1]).toContain(`в разделе «${card.documents.section}»`);
    expect(t.cancel.paragraphs[0]).toContain(`«${ru.app.requestCard.actions.cancel}»`);
    // Подпись кнопки с тремя точками на экране не видна — человека к ней не отсылаем.
    expect(t.cancel.paragraphs[0]).not.toContain(ru.app.requestCard.actions.menu);
  });

  it("ФИО и ИИН — когда принимают цену, а не «когда заключаете оферту»", () => {
    expect(t.how.steps[2]).toBe("Примите цену мастера и подпишите оферту: в ней цена, срок и условия.");
    expect(t.change.paragraphs[1]).toContain("когда принимаете цену мастера или предлагаете свою");
  });
});

describe("/help для мастера", () => {
  const m = ru.app.masterProfile.help;
  const asMaster = async () => {
    h.guest = false;
    h.role = "EXECUTOR";
    return render();
  };

  it.each(["mobile", "desktop"] as const)("%s: свои вопросы с якорями, один h1, «Назад: Главная», без главного действия", async (device) => {
    h.device = device;
    const out = await asMaster();
    expect(count(out, "<h1")).toBe(1);
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(m.title);
    expect(count(out, "data-primary-action")).toBe(0);
    expect(out).toContain('href="/"');
    expect([...out.matchAll(/<h2 id="([a-z-]+)"/g)].map((x) => x[1])).toEqual(Object.values(MASTER_HELP_ANCHORS));
    for (const section of [m.requests, m.price, m.money, m.dispute, m.contacts]) expect(out).toContain(section.title);
  });

  it("гарантия 6% и «вы получите» — суммы из модуля; защиты сделки покупателя (2%) нет; деньги не проходят через счета сервиса", async () => {
    const out = await asMaster();
    expect(out).toContain("Гарантия оплаты и клиента (6%)");
    expect(out).toContain(formatMoney(20_000_000n));
    expect(out).toContain(formatMoney(18_800_000n));
    expect(out).toContain(m.money.paragraphs[0]);
    expect(out).toContain("Не принимайте оплату напрямую");
    expect(m.dispute.paragraphs[1]).toContain("Если деньги делятся, акт не нужен.");
    expect(out).not.toMatch(/2\s?%|Защита сделки/);
  });

  it("заполняет анкету мастера (роль ещё покупателя) — «Помощь» мастера; выбрал «Заказать мебель» — покупателя", async () => {
    h.guest = false;
    h.chosen = "EXECUTOR";
    expect(await render()).toContain(m.requests.title);
    h.chosen = "CLIENT";
    expect(await render()).toContain(t.how.title);
  });

  it("покупатель не видит вопросов мастера, мастер — вопросов покупателя", async () => {
    h.guest = false;
    const buyer = await render();
    expect(buyer).not.toContain(m.requests.title);
    const master = await asMaster();
    expect(master).not.toContain(t.how.title);
    expect(master).not.toContain(t.notFit.title);
  });
});

describe("/help: документы сервиса", () => {
  const docs = ru.app.profile.documents;
  it.each([
    ["покупатель", "CLIENT", HELP_ANCHORS.documents],
    ["мастер", "EXECUTOR", MASTER_HELP_ANCHORS.documents],
  ] as const)("%s: раздел с якорем, ссылки на публичную оферту и политику конфиденциальности", async (_who, role, anchor) => {
    h.guest = false;
    h.role = role;
    const out = await render();
    const section = out.slice(out.indexOf(`<h2 id="${anchor}"`));
    expect(section).toContain(`>${docs.title}</h2>`);
    expect(section).toMatch(new RegExp(String.raw`<a [^>]*href="/offer"[^>]*>[\s\S]*?${docs.offer}`));
    expect(section).toMatch(new RegExp(String.raw`<a [^>]*href="/privacy"[^>]*>[\s\S]*?${docs.privacy}`));
  });
});
