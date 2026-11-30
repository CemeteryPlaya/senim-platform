import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { ru } from "@/i18n/ru";

/**
 * Подвал гостя (чек-лист банка, пп. 2–5; Review Focus 4): виден целиком в конце прокрутки, не шире экрана, не под доком и
 * не под панелью вкладок — на iPhone при 360 px и шрифте 200 % и на компьютере, в светлой и тёмной теме; ссылки подвала
 * открывают страницы (не 404/500); знаки платёжных систем загружены, на каждой теме виден один файл знака. Снимки — в
 * папке вывода Playwright (`--output`), их смотрит исполнитель.
 */

const f = ru.app.shell.footer;
const SCHEMES = ["light", "dark"] as const;

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox();
  if (!b) throw new Error("элемент не на экране");
  return b;
};

/** Прокрутка до самого низа и ожидание загрузки видимых знаков. */
async function toBottom(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const marks = page.locator("[data-site-footer] img:visible");
  await expect.poll(() => marks.evaluateAll((els) => els.every((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))).toBe(true);
}

/** Видимые знаки: по одному на знак (вторая тема скрыта), осмысленный alt. */
async function visibleMarks(page: Page): Promise<string[]> {
  return page.locator("[data-site-footer] img:visible").evaluateAll((els) => els.map((el) => (el as HTMLImageElement).alt));
}

test.describe("подвал: iPhone, 360 px, шрифт 200 %", () => {
  test.skip(({ isMobile }) => !isMobile, "только проект mobile");
  test.use({ userAgent: devices["iPhone 13"].userAgent, viewport: { width: 360, height: 740 } });

  for (const scheme of SCHEMES) {
    for (const path of ["/v2", "/v2/about"]) {
      test(`${scheme} ${path}: подвал целиком в конце прокрутки, не шире экрана, над панелью вкладок и доком`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(path);
        await page.addStyleTag({ content: "html{font-size:200%}" });
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
        const footer = page.locator("[data-site-footer]");
        await expect(footer).toHaveCount(1);
        if (path === "/v2/about") {
          await page.locator("#services").scrollIntoViewIfNeeded();
          await page.screenshot({ path: info.outputPath(`services-iphone-360-200-${scheme}.png`) });
        }
        await toBottom(page);

        // Ничего на странице не шире окна: если шире — какие элементы (самые глубокие) выходят за край.
        const wide = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const out = [...document.body.querySelectorAll("*")].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > vw + 0.5 && ![...el.children].some((c) => c.getBoundingClientRect().right > vw + 0.5);
          });
          return { scroll: document.documentElement.scrollWidth, client: vw, offenders: out.slice(0, 5).map((el) => (el.closest("a, button") ?? el).outerHTML.slice(0, 200)) };
        });
        expect(wide.scroll, `страница шире окна: ${wide.offenders.join(" | ")}`).toBeLessThanOrEqual(wide.client);

        // Всё содержимое подвала — в ширине экрана; ссылки — не ниже 48 px.
        const parts = await footer.evaluate((root) =>
          [...root.querySelectorAll("p, a, li, img")]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { html: el.outerHTML.slice(0, 80), left: r.left, right: r.right, height: r.height, link: el.tagName === "A" };
            }),
        );
        for (const part of parts) {
          expect(part.left, part.html).toBeGreaterThanOrEqual(0);
          expect(part.right, part.html).toBeLessThanOrEqual(360 + 0.5);
          if (part.link) expect(part.height, part.html).toBeGreaterThanOrEqual(48);
        }

        // Последняя строка («© …») — выше панели вкладок: не перекрыта.
        const copyright = footer.getByText(/^© \d{4} /);
        const bar = page.locator("[data-tab-bar]");
        const last = await box(copyright);
        expect(last.y + last.height, "«©» под панелью вкладок").toBeLessThanOrEqual((await box(bar)).y);
        // …и выше растворения над панелью (bar-underlay, fixed у нижнего края): текст не тонет в фоне.
        const underlay = await box(page.locator("[data-bar-underlay]"));
        expect(last.y + last.height, "«©» в растворении над панелью").toBeLessThanOrEqual(underlay.y + 0.5);
        // Док экрана (если есть) к этому месту отпущен и подвал не перекрывает.
        const dock = page.locator("[data-action-dock]");
        if ((await dock.count()) > 0) {
          const d = await box(dock);
          expect(d.y + d.height, "док наезжает на подвал").toBeLessThanOrEqual((await box(footer)).y + 1);
        }

        expect(await visibleMarks(page)).toEqual([f.marks.visa, f.marks.mastercard]);
        await page.screenshot({ path: info.outputPath(`footer-iphone-360-200-${scheme}${path.replace(/\//g, "-")}.png`) });
      });
    }
  }
});

test.describe("подвал: гостевой экран с доком (телефон)", () => {
  test.skip(({ isMobile }) => !isMobile, "только проект mobile");

  /** Прокрутка: 0 — начало, 1 — самый низ. */
  const scrollTo = (page: Page, fraction: number) =>
    page.evaluate((f) => window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) * f), fraction);

  // Витрина дока (длинная страница) и профиль мастера — экраны гостя с доком главного действия.
  for (const path of ["/v2/ui-kit/dock", "/v2/executors/5"]) {
    test(`${path}: в начале док над панелью с зазором 8 px; в конце док отпущен над подвалом, подвал ничем не перекрыт`, async ({ page }) => {
      await page.goto(path);
      const dock = page.locator("[data-action-dock]");
      const bar = page.locator("[data-tab-bar]");
      const footer = page.locator("[data-site-footer]");
      await expect(dock).toBeVisible();
      await expect(footer).toHaveCount(1);

      await scrollTo(page, 0);
      await expect.poll(async () => Math.abs((await box(bar)).y - ((await box(dock)).y + (await box(dock)).height) - 8)).toBeLessThanOrEqual(2);

      await toBottom(page);
      const [d, f, b] = await Promise.all([box(dock), box(footer), box(bar)]);
      expect(d.y + d.height, "док наезжает на подвал").toBeLessThanOrEqual(f.y + 1);
      // Последний элемент подвала («© …») целиком на экране, выше панели вкладок и выше растворения над ней.
      const last = await box(footer.getByText(/^© \d{4} /));
      expect(last.y, "«©» за верхним краем").toBeGreaterThanOrEqual(0);
      expect(last.y + last.height, "«©» под панелью вкладок").toBeLessThanOrEqual(b.y);
      const underlay = await box(page.locator("[data-bar-underlay]"));
      expect(last.y + last.height, "«©» в растворении над панелью").toBeLessThanOrEqual(underlay.y + 0.5);
      // Подвал не под панелью: панель начинается не выше конца подвала.
      expect(f.y + f.height, "подвал под панелью вкладок").toBeLessThanOrEqual(b.y + 1);
      const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(width.scroll, "страница шире окна").toBeLessThanOrEqual(width.client);
    });
  }
});

test.describe("подвал: компьютер", () => {
  test.skip(({ isMobile }) => isMobile, "только проект desktop");

  for (const scheme of SCHEMES) {
    for (const path of ["/v2", "/v2/offer"]) {
      test(`${scheme} ${path}: подвал под содержимым, ссылки строкой, знаки справа от названия`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(path);
        const footer = page.locator("[data-site-footer]");
        await expect(footer).toHaveCount(1);
        await toBottom(page);
        const nav = footer.getByRole("navigation", { name: f.navLabel });
        await expect(nav.getByRole("link")).toHaveText([f.about, f.services, f.help, f.offer, f.privacy]);
        expect(await visibleMarks(page)).toEqual([f.marks.visa, f.marks.mastercard]);
        await page.screenshot({ path: info.outputPath(`footer-desktop-${scheme}${path.replace(/\//g, "-")}.png`) });
      });
    }
  }

  test("каждая ссылка подвала открывает страницу (не 404/500); «Услуги и цены» — раздел на «О сервисе»", async ({ page }) => {
    await page.goto("/v2");
    const footer = page.locator("[data-site-footer]");
    const hrefs = await footer.locator("a[href^='/']").evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThanOrEqual(5);
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBe(200);
    }
    await footer.getByRole("link", { name: f.services }).click();
    await expect(page).toHaveURL(/\/v2\/about#services$/);
    await expect(page.getByRole("heading", { level: 2, name: ru.app.guest.about.services.title })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("services-desktop-light.png") });
  });
});
