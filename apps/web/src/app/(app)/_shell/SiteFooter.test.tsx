import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { brand } from "@/config/brand";
import { company } from "@/config/company";
import { ALL_FILLED, GAP, sampleCompany } from "@/i18n/company-samples.test-utils";
import { assertNoPlaceholders } from "@/i18n/placeholders";
import { ru } from "@/i18n/ru";
import { count, hasClass, html } from "@/kit/test-utils";
import { PAYMENT_MARKS, type PaymentMarks } from "./payment-marks";
import { SiteFooter } from "./SiteFooter";

const f = ru.app.shell.footer;
const empty = sampleCompany(0, null);
const filled = sampleCompany(ALL_FILLED, "bank");
const YEAR = 2026;

/** Набор знаков, как он будет, когда придёт файл Visa Secure (размер — по правилам Visa: ширина 60–155 px). */
const COMPLETE: PaymentMarks = {
  acceptance: PAYMENT_MARKS.acceptance,
  secure: PAYMENT_MARKS.secure.map((m) => m.files ? m : { ...m, files: { light: "/payments/visa-secure.svg", dark: "/payments/visa-secure-dark.svg", width: 100, height: 100 } }),
};

/** Видимый текст подвала строками (по закрывающим тегам), без тегов и сущностей. */
const lines = (out: string): string[] =>
  out
    .replace(/<\/(p|li)>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
const alts = (out: string): string[] => [...out.matchAll(/<img [^>]*alt="([^"]*)"/g)].map((m) => m[1]);
const hrefs = (out: string): string[] => [...out.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);

describe("SiteFooter: реквизиты", () => {
  it.each(["mobile", "desktop"] as const)("%s, пустые реквизиты: ни одной подписи без значения, ни «—», «null», «[…]»", (device) => {
    const out = html(<SiteFooter device={device} company={empty} year={YEAR} />);
    const text = lines(out);
    assertNoPlaceholders(text);
    for (const line of text) {
      expect(line, line).not.toMatch(/^—$|:\s*$|БИН\s*$|БИН:/);
      expect(line, line).not.toMatch(GAP);
    }
    for (const label of [f.address, f.phone]) expect(out).not.toContain(label);
    expect(out).not.toContain("БИН");
    // Почта есть всегда (адрес поддержки, пока нет домена); правообладатель без наименования — название продукта.
    expect(out).toContain(`href="mailto:${brand.support.email}"`);
    expect(text).toContain(f.copyright(YEAR, brand.name));
  });

  it("заполненные реквизиты: наименование, БИН, адрес, телефон, почта и «© год наименование»", () => {
    const out = html(<SiteFooter device="desktop" company={filled} year={YEAR} />);
    const text = lines(out);
    assertNoPlaceholders(text);
    expect(out).toContain(filled.legalName ?? "нет");
    expect(out).toContain(`БИН ${filled.bin}`);
    expect(out).toContain(`${f.address}: ${filled.legalAddress}`);
    expect(out).toContain(`href="tel:${filled.phone?.replace(/\s/g, "")}"`);
    expect(out).toContain(`>${filled.phone}</a>`);
    // Почта — с возможным переносом после «@» (<wbr>), текст ссылки — сам адрес.
    expect(out).toContain(`>${filled.email.replace("@", "@<wbr/>")}</a>`);
    expect(text).toContain(f.copyright(YEAR, filled.legalName ?? "нет"));
    expect(f.copyright(YEAR, "ТОО «А»")).toBe("© 2026 ТОО «А»");
  });

  it("живые реквизиты (config/company.ts) тоже без заглушек; год по умолчанию — текущий", () => {
    const out = html(<SiteFooter device="mobile" />);
    assertNoPlaceholders(lines(out));
    expect(out).toContain(`© ${new Date().getFullYear()} ${company.legalName ?? brand.name}`);
  });
});

describe("SiteFooter: ссылки", () => {
  it.each(["mobile", "desktop"] as const)("%s: название продукта, «О сервисе», «Услуги и цены», «Помощь», оферта и политика — адресами to(); каждая ссылка ≥ 48 px", (device) => {
    const out = html(<SiteFooter device={device} company={filled} year={YEAR} />);
    expect(out).toContain(`>${brand.name}</p>`);
    const nav = out.slice(out.indexOf("<nav"), out.indexOf("</nav>"));
    expect(nav).toContain(`aria-label="${f.navLabel}"`);
    const links = [...nav.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ["/v2/about", f.about],
      ["/v2/about#services", f.services],
      ["/v2/help", f.help],
      ["/v2/offer", f.offer],
      ["/v2/privacy", f.privacy],
    ]);
    for (const tag of out.match(/<a [^>]*>/g) ?? []) expect(hasClass(tag, "min-h-control"), tag).toBe(true);
  });

  it("тихий: текст 15 px muted, без главного действия и без кнопок", () => {
    const out = html(<SiteFooter device="desktop" company={filled} year={YEAR} />);
    expect(out).not.toContain("data-primary-action");
    expect(out).not.toContain("<button");
    for (const tag of out.match(/<a [^>]*>/g) ?? []) {
      expect(hasClass(tag, "text-sub"), tag).toBe(true);
      expect(hasClass(tag, "text-muted"), tag).toBe(true);
    }
    expect(out).toMatch(/^<footer data-site-footer/);
  });

  it("ссылки подвала ведут на существующие страницы v2", () => {
    const out = html(<SiteFooter device="desktop" company={filled} year={YEAR} />);
    for (const href of hrefs(out).filter((h) => h.startsWith("/v2/"))) {
      const page = href.replace(/#.*$/, "").replace(/^\/v2\//, "");
      expect(existsSync(path.join(process.cwd(), "src/app/(app)/v2", page, "page.tsx")), href).toBe(true);
    }
  });
});

describe("SiteFooter: знаки платёжных систем", () => {
  it("файлы знаков лежат в public/ и описаны в SOURCES.md", () => {
    const sources = path.join(process.cwd(), "public/payments/SOURCES.md");
    expect(existsSync(sources)).toBe(true);
    for (const mark of [...PAYMENT_MARKS.acceptance, ...PAYMENT_MARKS.secure]) {
      if (!mark.files) continue;
      for (const file of [mark.files.light, mark.files.dark]) expect(existsSync(path.join(process.cwd(), "public", file)), file).toBe(true);
    }
  });

  it("все знаки на месте: 4 знака с осмысленным alt, одной высоты; знаки 3-D Secure — отдельной группой", () => {
    const out = html(<SiteFooter device="desktop" company={filled} year={YEAR} marks={COMPLETE} />);
    expect([...new Set(alts(out))]).toEqual([f.marks.visa, f.marks.mastercard, f.marks.visaSecure, f.marks.idCheck]);
    for (const tag of out.match(/<img [^>]*>/g) ?? []) {
      expect(hasClass(tag, "h-payment-mark"), tag).toBe(true);
      expect(hasClass(tag, "w-auto"), tag).toBe(true);
    }
    expect(count(out, `aria-label="${f.marks.acceptanceLabel}"`)).toBe(1);
    expect(count(out, `aria-label="${f.marks.secureLabel}"`)).toBe(1);
  });

  it("у знака с отдельным файлом для тёмной темы — два изображения: светлое скрыто в тёмной теме, тёмное — в светлой", () => {
    const out = html(<SiteFooter device="desktop" company={filled} year={YEAR} marks={COMPLETE} />);
    const visa = out.match(/<img [^>]*alt="Visa"[^>]*>/g) ?? [];
    expect(visa).toHaveLength(2);
    expect(visa.some((t) => t.includes('src="/payments/visa.svg"') && hasClass(t, "only-light"))).toBe(true);
    expect(visa.some((t) => t.includes('src="/payments/visa-white.svg"') && hasClass(t, "only-dark"))).toBe(true);
    // Символ Mastercard — один файл для обеих тем (полноцветный допускается на любом фоне).
    const mc = out.match(/<img [^>]*alt="Mastercard"[^>]*>/g) ?? [];
    expect(mc).toHaveLength(1);
    const tag = mc[0] ?? "";
    expect(hasClass(tag, "only-light") || hasClass(tag, "only-dark")).toBe(false);
  });

  it("файла Visa Secure ещё нет: группа 3-D Secure не рисуется целиком (без Visa Secure нельзя показывать ID Check), знаки приёма — есть", () => {
    expect(PAYMENT_MARKS.secure.find((m) => m.id === "visa-secure")?.files).toBeNull();
    const out = html(<SiteFooter device="mobile" company={filled} year={YEAR} />);
    expect([...new Set(alts(out))]).toEqual([f.marks.visa, f.marks.mastercard]);
    expect(out).not.toContain(f.marks.secureLabel);
    expect(out).not.toContain("id-check");
  });
});
