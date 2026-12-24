import { cn } from "./cn";

/**
 * Варианты кнопки. Одна главная на экран: `primary` (графит) или `inverse` — та же главная в «тёмном» контексте поверх
 * фото (белая заливка, графитовый текст; одинакова в обеих темах — фото задаёт свет само). Остальное — `secondary`,
 * `quiet`, `danger`.
 */
export type ButtonVariant = "primary" | "inverse" | "secondary" | "quiet" | "danger";

/** Главные варианты: только размер `md`, метка `data-primary-action`. */
type MainVariant = "primary" | "inverse";
/**
 * `md` — 48 px; `sm` — второстепенные действия внутри карточек и действие в шапке компьютера (вторичная кнопка,
 * Ruling 25): база — доступная высота 48 px, на компьютере 36 px (`desktop:min-h-control-sm`). Главная — только `md`.
 */
export type ButtonSize = "md" | "sm";

/**
 * Вариант и размер: у главной кнопки (`primary`, в том числе по умолчанию, и `inverse`) размер только `md` — `sm` не
 * собирается типом.
 */
export type ButtonLook =
  | { variant?: "primary"; size?: "md" }
  | { variant: "inverse"; size?: "md" }
  | { variant: Exclude<ButtonVariant, MainVariant>; size?: ButtonSize };

type Extras = {
  /** На всю ширину контейнера. */
  full?: boolean;
  /** Ожидание: нет отклика на наведение и нажатие. */
  pending?: boolean;
  /**
   * Только у `quiet`: без боковых отступов — подпись стоит по левой линии содержимого, как текст и `TextLink` рядом;
   * высота касания прежняя (48 px на телефоне), подпись в две строки — тоже по левой линии, наведение — подчёркивание
   * вместо подложки. У других вариантов не действует.
   */
  flush?: boolean;
};

export type StyleOptions = ButtonLook & Extras;

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-action text-on-action",
  inverse: "bg-on-photo text-on-inverse",
  // Вторичная — полупрозрачная заливка fill (ink 6 %/8 %) на любом фоне, текст ink; отключённая отличается текстом muted.
  secondary: "bg-fill text-ink",
  quiet: "bg-transparent text-ink",
  danger: "bg-danger-soft text-danger",
};

/** Отклик на наведение; у ожидающей не применяется, у отключённой гасится (not-disabled). */
const HOVER: Record<ButtonVariant, string> = {
  // Осветление (в тёмной теме — притемнение) к фону карточки, а не прозрачность: прозрачная кнопка выглядит блёклой.
  primary: "hover:not-disabled:bg-action-hover",
  // Белая на фото: наведение — затемнение на 8% (inverse-hover), а не прозрачность (фото проступало бы сквозь кнопку).
  inverse: "hover:not-disabled:bg-inverse-hover",
  secondary: "hover:not-disabled:bg-fill-strong",
  quiet: "hover:not-disabled:bg-fill",
  danger: "hover:not-disabled:opacity-80",
};

/**
 * Отключённая — одинаково у всех вариантов: без заливки (прозрачный фон), тонкий контур line внутри, текст muted,
 * курсор «нельзя», без прозрачности. От вторичной (заливка fill, текст ink) отличается и формой (контур вместо заливки),
 * и цветом текста; на тёмном и светлом фоне читается одинаково (muted на canvas/surface — contrast.test.ts). Ожидающая
 * (pending) — полный цвет варианта и индикатор.
 */
const DISABLED = "disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted disabled:ring-1 disabled:ring-inset disabled:ring-line";

const SIZES: Record<ButtonSize, string> = {
  md: "min-h-control text-body",
  sm: "min-h-control desktop:min-h-control-sm text-sub",
};

/** Боковые отступы по размеру; у тихой кнопки с `flush` их нет. */
const PADDING: Record<ButtonSize, string> = {
  md: "px-6",
  sm: "px-4",
};

/**
 * Классы по уже разобранным пропсам. Только для файлов kit (Button, ButtonLink): запрет `sm` у главной держит тип
 * пропсов компонента, а не эта функция; вне kit модуль не импортируется (сторож, правило 10).
 */
export function lookClasses({
  variant = "primary",
  size = "md",
  full = false,
  pending = false,
  flush = false,
}: { variant?: ButtonVariant; size?: ButtonSize } & Extras): string {
  const flat = flush && variant === "quiet";
  return cn(
    "relative inline-flex min-w-0 max-w-full items-center justify-center gap-2 rounded-control font-semibold no-underline",
    flat ? "text-left" : "text-center",
    "aria-disabled:cursor-not-allowed",
    SIZES[size],
    !flat && PADDING[size],
    VARIANTS[variant],
    DISABLED,
    !pending && ["pressable", flat ? "hover:not-disabled:underline" : HOVER[variant]],
    full && "w-full",
  );
}

/** Классы кнопки — для случаев, когда нужен не `<button>` и не `<Link>`. */
export function buttonClasses(options: StyleOptions = {}): string {
  return lookClasses(options);
}

/** Метка главного действия: по ней тесты считают «одна главная кнопка на экран». */
export const primaryMark = (variant: ButtonVariant = "primary") => (variant === "primary" || variant === "inverse" ? true : undefined);
