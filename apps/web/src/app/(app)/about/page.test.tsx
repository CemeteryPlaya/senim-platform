import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { count, hasClass, html } from "@/kit/test-utils";
import { computeDealMoney } from "@/modules/payments";
import { withFeature } from "../../../../test/factories/companies";
import { GuestHome } from "../_home/GuestHome";
import { ABOUT_ANCHORS } from "./anchors";

type Role = "CLIENT" | "EXECUTOR" | "OPERATOR" | "MEASURER";

const h = vi.hoisted(() => ({
  shell: { user: null as { role: Role } | null, unavailable: false },
  device: "desktop" as "mobile" | "desktop",
  theme: "system" as "system" | "light" | "dark",
}));

// Барьер первых шагов проверяет onboarding-gate.test.tsx; здесь вошедший их уже прошёл (или гость).
vi.mock("../_shell/auth", () => ({ userPastOnboarding: async () => h.shell.user }));
vi.mock("@/platform/device", () => ({ getDevice: async () => h.device }));
vi.mock("@/kit/theme", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/kit/theme")>()), getTheme: async () => h.theme }));
// Действия сервера в статическом рендере не вызываются; модуль действия тянет env и базу.
vi.mock("../_shell/theme-actions", () => ({ chooseTheme: vi.fn(async () => undefined) }));

const { default: AboutPage } = await import("./page");

const t = ru.app.guest.about;
const render = async () => html(await AboutPage());

beforeEach(() => {
  h.shell = { user: null, unavailable: false };
  h.device = "desktop";
  h.theme = "system";
});

describe("/about: структура", () => {
  it("один h1 и «Назад: Главная»; подзаголовка-оглавления нет", async () => {
    const out = await render();
    expect(out).not.toContain("сколько это стоит и что делать");
    expect(count(out, "<h1")).toBe(1);
    expect(out.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(t.title);
    expect(out).toContain('href="/"');
    expect(out).toContain(t.backLabel);
  });

  it("четыре раздела h2 с якорями из anchors.ts; запас над заголовком при переходе по якорю", async () => {
    const out = await render();
    const headings = out.match(/<h2 id="[a-z]+"[^>]*>/g) ?? [];
    expect(headings.map((x) => x.match(/id="([a-z]+)"/)?.[1])).toEqual(Object.values(ABOUT_ANCHORS));
    for (const tag of headings) expect(hasClass(tag, "desktop:scroll-anchor")).toBe(true);
    expect(out).toContain(`>${t.refusal.title}</h2>`);
    expect(Object.values(ABOUT_ANCHORS)).toEqual(["services", "money", "refusal", "master"]);
  });

  it("каждый якорь из «Помощи» главной существует на «О сервисе»", async () => {
    const out = await render();
    const ids = [...out.matchAll(/<h2 id="([a-z]+)"/g)].map((m) => m[1]);
    const home = html(<GuestHome device="desktop" />);
    const hashes = [...home.matchAll(/href="\/about#([a-z]+)"/g)].map((m) => m[1]);
    // «Вы мастер? Как получать заказы» и «Подробнее» о цене.
    expect(hashes).toEqual([ABOUT_ANCHORS.master, ABOUT_ANCHORS.services]);
    for (const hash of hashes) expect(ids).toContain(hash);
  });

  it("фотографий нет, запретных слов нет", async () => {
    expect(await render()).not.toContain("<img");
    expect(JSON.stringify(t)).not.toMatch(/эскроу|комисси|демо|тестов/i);
  });
});

describe("/about: услуги и цены (чек-лист банка, п. 4)", () => {
  const s = t.services;

  it("один раздел о цене — «Услуги и цены» с якорем services, первым; «Сколько это стоит» и якоря price больше нет", async () => {
    const out = await render();
    expect(s.title).toBe("Услуги и цены");
    expect(out).toContain(`<h2 id="${ABOUT_ANCHORS.services}"`);
    expect(out.match(/<h2 id="([a-z]+)"/)?.[1]).toBe(ABOUT_ANCHORS.services);
    expect(Object.keys(ABOUT_ANCHORS)).not.toContain("price");
    expect(out).not.toContain("Сколько это стоит");
    expect(count(out, `>${s.title}</h2>`)).toBe(1);
  });

  it("что делает площадка: подбор мастера, оферта и документы, деньги в банке под защитой, спор — строками одной карточки", async () => {
    const out = await render();
    const section = out.slice(out.indexOf(`>${s.title}</h2>`), out.indexOf(`>${s.buyerLabel}<`));
    expect(s.items).toHaveLength(4);
    for (const item of s.items) {
      expect(section).toContain(`>${item.title}<`);
      expect(section).toContain(`>${item.text}<`);
    }
    expect(JSON.stringify(s.items)).toContain("в банке под защитой");
  });

  it("покупатель — «0 ₸ за пользование», мастер — «Гарантия оплаты и клиента (6%)» — отдельными карточками с подписями ролей", async () => {
    const out = await render();
    expect(s.buyerTitle).toBe("0 ₸ за пользование");
    expect(s.masterTitle).toBe("Гарантия оплаты и клиента (6%)");
    expect(out).toContain(`>${s.buyerTitle}</h3>`);
    expect(out).toContain(`>${s.masterTitle}</h3>`);
    const at = (x: string) => out.indexOf(x);
    expect(at(s.buyerLabel)).toBeGreaterThan(0);
    expect(at(s.buyerLabel)).toBeLessThan(at(`>${s.buyerTitle}</h3>`));
    expect(at(s.masterLabel)).toBeGreaterThan(at(`>${s.buyerTitle}</h3>`));
    expect(at(s.masterLabel)).toBeLessThan(at(`>${s.masterTitle}</h3>`));
    expect(out).not.toMatch(/Защита сделки|2\s?%/);
    expect(JSON.stringify(s)).toContain("без доплат");
    expect(count(out, "<h1")).toBe(1);
  });

  it("пример: 200 000 ₸ → покупатель платит 200 000 ₸, мастер получает 188 000 ₸ — из одного значения и сверено с computeDealMoney", async () => {
    const price = 200_000n * 100n;
    const protection = 0n; // ADR-015: покупатель платит цену без доплат
    const guarantee = (price * 6n) / 100n;
    const money = computeDealMoney(price);
    expect(money.buyerTotalTiyn).toBe(price + protection);
    expect(money.payoutTiyn).toBe(price - guarantee);
    const out = await render();
    expect(out).toContain(`${s.buyerPrice} <span class="whitespace-nowrap tabular-nums text-ink">${formatMoney(price)}</span>`);
    expect(out).toContain(`${s.masterPrice} <span class="whitespace-nowrap tabular-nums text-ink">${formatMoney(price)}</span>`);
    expect(out).toContain(formatMoney(price + protection));
    expect(out).toContain(formatMoney(guarantee));
    expect(out).toContain(formatMoney(price - guarantee));
    expect(formatMoney(price - guarantee).replace(/\s/g, " ")).toBe("188 000 ₸");
    expect(formatMoney(guarantee).replace(/\s/g, " ")).toBe("12 000 ₸");
  });
});

describe("/about: как стать мастером", () => {
  it("до входа сказано, что понадобится (ИИН, почта) и что оплата одна, без аванса; сумма примера — только в «Услугах и ценах»", async () => {
    const out = await render();
    const section = out.slice(out.indexOf(`<h2 id="${ABOUT_ANCHORS.master}"`));
    expect(section).toContain("Понадобятся ИИН (для ТОО — БИН и ИИН директора) и почта.");
    expect(section).toContain("Оплата одна — после приёмки мебели, аванса нет.");
    expect(t.master.paragraphs.join(" ")).not.toMatch(/₸|%/);
  });

  it("что с номера мастера не заказать, сказано только при включённом правиле (ADR-023, флаг oneRole)", async () => {
    expect(await render()).not.toContain(t.master.noOrders);
    await withFeature("oneRole", true, async () => expect(await render()).toContain(t.master.noOrders));
  });
});

describe("/about: главное действие по роли", () => {
  it("гость на компьютере: кнопка в правой колонке (оглавление без шевронов), внизу страницы её нет, колонка прилипает", async () => {
    const out = await render();
    expect(count(out, "data-primary-action")).toBe(1);
    const primary = out.match(/<a [^>]*data-primary-action[^>]*>([^<]*)<\/a>/);
    expect(primary?.[1]).toBe(t.clientAction);
    expect(primary?.[0]).toContain('href="/login?role=client&amp;next=%2Frequests%2Fnew"');
    expect(out.indexOf("data-primary-action")).toBeGreaterThan(out.indexOf(t.tocTitle));
    expect(out).toContain("desktop:sticky-aside");
    const toc = out.slice(out.indexOf(`>${t.tocTitle}</h2>`), out.indexOf("data-primary-action"));
    expect(toc).not.toContain("lucide-chevron-right");
    expect(toc.match(/href="\/about#[a-z]+"/g)).toHaveLength(4);
    expect(out).toContain('href="/login?role=executor"');
    expect(out).not.toContain("mobile:sticky");
  });

  it("гость на телефоне: одна кнопка в панели действий в конце, правой колонки нет", async () => {
    h.device = "mobile";
    const out = await render();
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out.indexOf("data-primary-action")).toBeGreaterThan(out.lastIndexOf("</section>"));
    expect(out).toContain("mobile:sticky");
    expect(out).not.toContain("desktop:sticky-aside");
    expect(out).not.toContain(`>${t.tocTitle}</h2>`);
  });

  it("заказчик: «Создать заявку» ведёт на новую заявку, ссылка мастера остаётся", async () => {
    h.shell = { user: { role: "CLIENT" }, unavailable: false };
    const out = await render();
    const primary = out.match(/<a [^>]*data-primary-action[^>]*>([^<]*)<\/a>/);
    expect(primary?.[1]).toBe(t.createRequest);
    expect(primary?.[0]).toContain('href="/requests/new"');
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).not.toContain("role=client");
    expect(out).toContain("role=executor");
  });

  for (const role of ["EXECUTOR", "OPERATOR"] as const) {
    it(`${role}: главного действия нет, ссылки регистрации мастера нет, входа тоже`, async () => {
      h.shell = { user: { role }, unavailable: false };
      for (const device of ["desktop", "mobile"] as const) {
        h.device = device;
        const out = await render();
        expect(out).not.toContain("data-primary-action");
        expect(out).not.toContain("/login");
        expect(out).not.toContain(t.master.action);
        expect(count(out, "<h1")).toBe(1);
      }
    });
  }
});

describe("/about: оформление", () => {
  it.each(["desktop", "mobile"] as const)("%s: гость видит раздел «Оформление» внизу страницы с переключателем темы", async (device) => {
    h.device = device;
    h.theme = "dark";
    const out = await render();
    const text = ru.app.shell.theme;
    // Раздел — после всех четырёх (оглавление справа на компьютере стоит в разметке позже, но это другая колонка).
    expect(out.indexOf(`>${text.section}</h2>`)).toBeGreaterThan(out.indexOf(`>${t.master.title}</h2>`));
    const section = out.slice(out.indexOf(`>${text.section}</h2>`));
    // Подпись группы — только для диктора: раздел уже назван заголовком.
    expect(section).toContain(`<legend class="sr-only">${text.sectionLegend}</legend>`);
    for (const label of [text.system, text.light, text.dark]) expect(section).toContain(`>${label}</button>`);
    expect(section.match(/aria-pressed="true"[^>]*>([^<]*)</)?.[1]).toBe(text.dark);
  });

  it("вошедшему переключатель тоже доступен", async () => {
    h.shell = { user: { role: "CLIENT" }, unavailable: false };
    expect(await render()).toContain(`>${ru.app.shell.theme.light}</button>`);
  });
});
