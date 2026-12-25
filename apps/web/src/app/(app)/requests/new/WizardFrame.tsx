"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useTransition, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { requests as requestsApp } from "@/i18n/ru/app/requests";
import { ActionDock, Button, Notice, Stack, toast, WizardHeader } from "@/kit";
import { WIZARD_SCREENS, type WizardScreen } from "@/modules/requests/client";
import type { Device } from "@/platform/device";
import { FormError } from "../../_shell/FormError";
import { useClientKey } from "../../_shell/client-key";
import { useActionForm } from "../../_shell/form";
import { saveStepAction } from "./actions";
import { DeleteDraft } from "./DeleteDraft";
import { readStep, stepErrors, TOTAL_STEPS, wizardHref, type Repeated } from "./steps";
import { forgetWizardKey, setUnsaved, unsavedStep, wizardKey } from "./wizard-memory";

const t = requestsApp.wizard;

/** id формы шага: кнопка дока стоит вне формы и связана с ней атрибутом `form`. */
export const WIZARD_FORM = "request-wizard";

/** Общее для шагов: черновик (или, до него, кому адресована заявка), «Назад», номер шага и строка прямой заявки. */
export type WizardBase = {
  draftId: string | null;
  /** Работа «Хочу похожее» — только до черновика. */
  like: string | null;
  /** Публичный номер мастера прямой заявки — только до черновика. */
  executor: number | null;
  index: number;
  back: { href: string; label: string };
  /** Подпись мастера прямой заявки из модуля («Исполнитель №N» по режиму показа имени) или `null`. */
  direct: string | null;
  device: Device;
  /** Черновик из отменённой заявки только что создан: что перенеслось, говорит плашка над полями. */
  repeated?: Repeated | null;
};

export type WizardForm = {
  pending: boolean;
  /** Общая ошибка (отказ модуля) или `null`. */
  error: string | null;
  /** Ошибки у полей: проверка схемой шага в браузере и ответ сервера; без поля — ключ `form`. */
  errors: Record<string, string>;
  /** Форма шага (хук ведёт по ней фокус к ошибке и снятие ошибки при правке); без неё рамка берёт свою. */
  formRef?: RefObject<HTMLFormElement | null>;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** «Назад» сохраняет шаг и ведёт на прошлый (шаг фото); без него «Назад» — обычная ссылка. */
  onBack?: (form: HTMLFormElement) => void;
};

/**
 * Форма шага «Дальше»: поля проверяет та же схема шага, что и сервер (ошибки сразу у полей, запрос не уходит), затем
 * `saveStepAction` сохраняет черновик и ведёт на следующий шаг. Повторное нажатие, пока идёт сохранение или переход, гасит `useActionForm` (один эффект). `blocked` —
 * отправлять рано (идёт загрузка фото): `onBlocked` объясняет почему. `saveOnBack` — «Назад» тоже сохраняет шаг (шаг фото:
 * загруженные фото иначе потерялись бы) и ведёт на прошлый. `onSave` — шаг проверен и уходит; `onRefused` — сервер отказал или связь оборвалась. `check` — своя проверка шага поверх схемы (не на «Назад»).
 */
export function useWizardStep(
  screen: WizardScreen,
  base: WizardBase,
  options: {
    blocked?: { when: boolean; onBlocked: () => void };
    saveOnBack?: boolean;
    /** Своя проверка шага поверх схемы (онлайн-замер: размеры и фото обязательны); `null` — верно. */
    check?: (fd: FormData) => Record<string, string> | null;
    onSave?: (fd: FormData) => void;
    onRefused?: () => void;
  } = {},
): WizardForm {
  const formRef = useRef<HTMLFormElement>(null);
  // Первый шаг без черновика создаёт его. Хранилища вкладки нет — ключ хотя бы от обрыва связи: тот же ввод — тот же ключ.
  const retry = useClientKey();
  const refused = () => {
    setUnsaved(base.draftId, screen, true);
    options.onRefused?.();
  };
  const saveStep: typeof saveStepAction = async (input) => {
    // Снимается до ответа: набранное, пока шаг сохраняется, — уже новая правка и помечает его снова.
    setUnsaved(base.draftId, screen, false);
    try {
      const result = await saveStepAction(input);
      if (!result.ok) {
        if (!base.draftId && result.code === "CONFLICT") forgetWizardKey();
        refused();
      }
      return result;
    } catch (error) {
      // Переход на следующий шаг — это успех.
      unstable_rethrow(error);
      refused();
      throw error;
    }
  };
  const form = useActionForm(saveStep, {
    formRef,
    // Тип мебели собирается из трёх полей: правка любого из них снимает ошибку выбора типа; правка любого поля — общую ошибку шага.
    clears: (name) => (["furnitureType", "furnitureTypeOther", "customType"].includes(name) ? ["furnitureTypeId", "customType", "form"] : ["form"]),
    toInput: (fd) => {
      const goto = fd.get("goto");
      const step = readStep(screen, fd);
      return {
        requestId: base.draftId,
        like: base.draftId ? null : base.like,
        executor: base.draftId ? null : base.executor,
        ...(base.draftId ? {} : { clientKey: wizardKey() ?? retry.keyFor({ step, like: base.like, executor: base.executor }) }),
        step,
        ...(typeof goto === "string" ? { goto: goto as WizardScreen } : {}),
      };
    },
  });

  /** Проверить и сохранить шаг; `goto` — куда потом (по умолчанию — следующий шаг). */
  function save(fd: FormData, goto?: WizardScreen) {
    if (options.blocked?.when) return options.blocked.onBlocked();
    // «Назад» с шага фото сохраняет то, что есть: обязательность фото онлайн-замера — только для «Дальше».
    const schema = stepErrors(screen, fd);
    const own = goto ? null : (options.check?.(fd) ?? null);
    const found = schema || own ? { ...own, ...schema } : null;
    if (found) {
      form.reject(found);
      return;
    }
    options.onSave?.(fd);
    if (goto) fd.set("goto", goto);
    void form.submit(fd);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save(new FormData(event.currentTarget));
  }

  const previous = base.index > 0 ? WIZARD_SCREENS[base.index - 1] : null;
  const onBack = options.saveOnBack && previous && base.draftId ? (el: HTMLFormElement) => save(new FormData(el), previous) : undefined;
  return { pending: form.pending, error: form.error, errors: form.fieldErrors, formRef, onSubmit, onBack };
}

/** Адрес недописанного шага раньше открытого. Просят прямо другой шаг (`step` в адресе) — не мешает; проверке мешает всегда. */
function unsavedHref({ draftId, index }: WizardBase): string | null {
  if (index < TOTAL_STEPS - 1 && new URLSearchParams(window.location.search).has("step")) return null;
  const step = unsavedStep(draftId, index);
  return step && wizardHref({ draft: draftId, step });
}

type FrameProps = {
  base: WizardBase;
  title: string;
  lead?: ReactNode;
  form: WizardForm;
  /** Подпись главной кнопки; по умолчанию «Дальше». */
  submitLabel?: string;
  /** Кнопка в ожидании не только во время отправки (идёт загрузка фото). */
  busy?: boolean;
  /** Под формой, над доком (сноска последнего шага). */
  footer?: ReactNode;
  /** Своя кнопка справа в строке заголовка шага (`WizardHeader action`): «Как это работает» на первом шаге. */
  action?: ReactNode;
  children: ReactNode;
};

/**
 * Рамка шага: «Назад», «Шаг N из 5» с полосой и единственный `<h1>` (WizardHeader), строка прямой заявки, пояснение,
 * поля, общая ошибка над кнопкой и одна главная кнопка в доке. После неудачной проверки фокус — на первое поле с ошибкой
 * (диктор прочитает её текст), у группы карточек — на её первый вариант. Тосты прошлого шага закрываются при открытии
 * этого. Человек дополнил пройденный шаг и ушёл без «Дальше» — черновик открывается на этом шаге, а не дальше: иначе заявка
 * ушла бы без правки (проверка не открывается и по своему адресу). Компьютер — колонка формы не шире 560 px по центру; телефон — кнопка над панелью вкладок.
 */
export function WizardFrame({ base, title, lead, form, submitLabel = t.next, busy = false, footer, action, children }: FrameProps) {
  const ownRef = useRef<HTMLFormElement>(null);
  const formRef = form.formRef ?? ownRef;
  const { onBack } = form;
  const router = useRouter();
  const [leaving, leave] = useTransition();
  useEffect(() => {
    toast.dismiss();
  }, []);
  useEffect(() => {
    const href = unsavedHref(base);
    if (href) leave(() => router.replace(href));
  }, [base, router]);

  /** Кнопку нажали раньше, чем открылся недописанный шаг: ведёт на него, а не отправляет. */
  function submit(event: FormEvent<HTMLFormElement>) {
    const href = unsavedHref(base);
    if (!href) return form.onSubmit(event);
    event.preventDefault();
    leave(() => router.replace(href));
  }

  /** «Назад» шапки — ссылка kit; когда шаг сохраняется и на «Назад», обычный переход заменяется сохранением. */
  function interceptBack(event: MouseEvent<HTMLDivElement>) {
    if (!onBack || !formRef.current || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest("a");
    if (!link || link.getAttribute("href") !== base.back.href) return;
    event.preventDefault();
    onBack(formRef.current);
  }

  // Цели подсказки «buyer-request-new» (спека 2026-12-15, §4.2) — только на первом шаге, где сценарий и показывается:
  // шапка шага («Шаг 1 из 5», заголовок) и «Назад».
  const first = base.index === 0;
  return (
    <div className="desktop:mx-auto desktop:max-w-narrow">
      <Stack gap="section">
        <Stack gap="tight">
          {/* Перехват нажатия на ссылку «Назад» внутри шапки (клавиатура даёт то же событие click). */}
          <div onClickCapture={interceptBack} data-guide={first ? "request-step" : undefined}>
            <WizardHeader
              step={base.index + 1}
              total={TOTAL_STEPS}
              title={title}
              back={first ? { ...base.back, guide: "request-back" } : base.back}
              action={action}
            />
          </div>
          {base.direct !== null && <p className="text-body text-ink">{t.directFor(base.direct)}</p>}
          {lead && <p className="text-body text-muted">{lead}</p>}
        </Stack>
        {base.repeated && (
          <Notice tone="info" title={t.repeated.title}>
            <p>{t.repeated.body}</p>
            {base.repeated.toAll && <p>{t.repeated.toAll}</p>}
            {base.repeated.designLeft && <p>{t.repeated.design}</p>}
          </Notice>
        )}
        <form
          id={WIZARD_FORM}
          ref={formRef}
          method="post"
          onSubmit={submit}
          noValidate
        >
          <Stack gap="section">
            {children}
            {form.errors.form && (
              <Notice tone="danger" live>
                {form.errors.form}
              </Notice>
            )}
            <FormError error={form.error} />
          </Stack>
        </form>
        {footer}
        {base.draftId !== null && <DeleteDraft draftId={base.draftId} device={base.device} />}
        <ActionDock>
          <Button type="submit" form={WIZARD_FORM} pending={form.pending || busy || leaving}>
            {submitLabel}
          </Button>
        </ActionDock>
      </Stack>
    </div>
  );
}
