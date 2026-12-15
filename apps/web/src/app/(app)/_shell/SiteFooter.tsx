import Link from "next/link";
import { company as liveCompany, type Company } from "@/config/company";
import { ru } from "@/i18n/ru";
import { cn } from "@/kit";
import type { Device } from "@/platform/device";
import { ABOUT_ANCHORS } from "../about/anchors";
import { PAYMENT_MARKS, shownMarks, type PaymentMark, type PaymentMarks } from "./payment-marks";
import { to } from "./paths";

const f = ru.app.shell.footer;

export type SiteFooterProps = {
  device: Device;
  /** Реквизиты; по умолчанию — config/company.ts (тесты передают образцы). */
  company?: Company;
  /** Знаки платёжных систем; по умолчанию — public/payments (payment-marks.ts). */
  marks?: PaymentMarks;
  /** Год в «©»; по умолчанию — текущий. */
  year?: number;
};

/** Ссылка подвала: тихая (15 px, muted), цель касания 48 px; наведение — подчёркивание, фокус — общее кольцо. */
const LINK = "inline-flex min-h-control items-center text-sub text-muted no-underline hover:underline";

/** Знак одной высоты (h-payment-mark); с отдельным файлом для тёмной темы — два изображения, видно одно (only-light / only-dark). */
function Mark({ mark }: { mark: PaymentMark }) {
  const files = mark.files;
  if (!files) return null;
  const image = (src: string, className: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- официальный SVG правообладателя как есть: next/image его не оптимизирует
    <img src={src} alt={mark.alt} width={files.width} height={files.height} decoding="async" loading="lazy" className={className} />
  );
  if (files.light === files.dark) return image(files.light, "h-payment-mark w-auto");
  return (
    <>
      {image(files.light, "only-light h-payment-mark w-auto")}
      {image(files.dark, "only-dark h-payment-mark w-auto")}
    </>
  );
}

/** Адрес почты с возможным переносом после «@»: при шрифте 200 % на телефоне строка рвётся там, а не посреди домена. */
function Email({ value }: { value: string }) {
  const at = value.indexOf("@");
  if (at < 0) return value;
  return (
    <>
      {value.slice(0, at + 1)}
      <wbr />
      {value.slice(at + 1)}
    </>
  );
}

/** Группа знаков строкой; между знаками — поле, которого требуют правила знаков (не меньше высоты «V» у Visa). */
function MarkGroup({ label, marks }: { label: string; marks: readonly PaymentMark[] }) {
  if (marks.length === 0) return null;
  return (
    <ul aria-label={label} className="flex flex-wrap items-center gap-4">
      {marks.map((mark) => (
        <li key={mark.id} className="flex">
          <Mark mark={mark} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Подвал сайта для гостя (чек-лист банка: п. 2 — знаки Visa и Mastercard и 3-D Secure, п. 3 — реквизиты, п. 4 — «Услуги и
 * цены», п. 5 — оферта и политика). Тихий, в духе Apple: над ним тонкая линия, весь текст 15 px `muted`, без кнопок и
 * главного действия — он не спорит с экраном. Порядок: название продукта, ссылки, реквизиты (пустые строки опускаются:
 * ни «БИН:», ни «—»), знаки платёжных систем, «© год правообладатель».
 * Телефон: ссылки столбцом по 48 px — при шрифте 200 % ничего не выходит за колонку. Компьютер: ссылки строкой, знаки —
 * справа от названия. Серверный компонент; рисует оболочка гостя (MobileShell, DesktopShell) после main.
 */
export function SiteFooter({ device, company = liveCompany, marks = PAYMENT_MARKS, year = new Date().getFullYear() }: SiteFooterProps) {
  const links = [
    { href: to("/about"), label: f.about },
    { href: `${to("/about")}#${ABOUT_ANCHORS.services}`, label: f.services },
    { href: to("/help"), label: f.help },
    { href: to("/offer"), label: f.offer },
    { href: to("/privacy"), label: f.privacy },
  ];
  const shown = shownMarks(marks);
  const marksBlock = (shown.acceptance.length > 0 || shown.secure.length > 0) && (
    // Знаки 3-D Secure — отдельно от знаков приёма, с заметным полем между группами (правила Mastercard ID Check).
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
      <MarkGroup label={f.marks.acceptanceLabel} marks={shown.acceptance} />
      <MarkGroup label={f.marks.secureLabel} marks={shown.secure} />
    </div>
  );

  const holder = company.legalName?.trim() || ru.common.brand;

  return (
    // Ширина и поля — как у области содержимого своей оболочки: телефон — колонка 560 px с полями 16 px (или шире выреза),
    // компьютер — 1100 px с полями 24 px. Линия сверху — по ширине текста, без полей. Телефон: нижнее поле footer-clear —
    // последняя строка в конце прокрутки выше растворения над панелью вкладок (и над местом дока, если он на экране).
    <footer
      data-site-footer
      className={cn("mx-auto w-full", device === "desktop" ? "max-w-content px-6 pb-12" : "max-w-column safe-gutter footer-clear")}
    >
      <div className="flex flex-col gap-6 border-t border-line pt-8 text-sub text-muted">
        <div className={cn("flex flex-wrap items-center gap-x-8 gap-y-4", device === "desktop" && "justify-between")}>
          <p className="text-headline text-ink">{ru.common.brand}</p>
          {device === "desktop" && marksBlock}
        </div>
        <nav aria-label={f.navLabel}>
          <ul className={cn("flex", device === "desktop" ? "flex-row flex-wrap gap-x-6" : "flex-col")}>
            {links.map((link) => (
              <li key={link.href}>
                {/* Без предзагрузки (спека 2026-12-15, R3): подвал виден гостю на каждой странице, а каждая
                    предзагрузка — динамический рендер; переход по подвалу редкий. */}
                <Link href={link.href} prefetch={false} className={LINK}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {/* Реквизиты и «©» — одним тихим блоком (на телефоне между ними знаки платёжных систем). */}
        <div className={cn("flex flex-col", device === "mobile" && "gap-6")}>
          <address className="flex flex-col not-italic">
            {f.requisites(company).map((row) =>
              row.key === "phone" || row.key === "email" ? (
                <p key={row.key} className="wrap-anywhere">
                  {row.label}:{" "}
                  <a href={row.key === "phone" ? `tel:${row.value.replace(/\s/g, "")}` : `mailto:${encodeURI(row.value)}`} className={LINK}>
                    {row.key === "email" ? <Email value={row.value} /> : row.value}
                  </a>
                </p>
              ) : (
                <p key={row.key} className="py-1">
                  {f.requisiteText(row)}
                </p>
              ),
            )}
          </address>
          {device === "mobile" && marksBlock}
          <p className={cn(device === "desktop" && "py-1")}>{f.copyright(year, holder)}</p>
        </div>
      </div>
    </footer>
  );
}
