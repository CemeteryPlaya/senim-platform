"use client";

import { onboarding } from "@/i18n/ru/app/onboarding";
import { ActionDock, Button, HiddenField, PageTitle, Stack, TextField } from "@/kit";
import { FormError } from "../_shell/FormError";
import { useActionForm } from "../_shell/form";
import { OnboardingHeader } from "../_shell/OnboardingHeader";
import { nameAction } from "./actions";

const t = onboarding.welcome;
const FORM = "welcome-form";

/** Шаг входа («Анкета: шаг N из 2», «Назад» нет) или смена имени из «Моих данных» («Назад» туда). */
export type WelcomeMode = { kind: "step"; step: number; total: number } | { kind: "change"; back: string };

type Props = {
  mode: WelcomeMode;
  /** Возврат после первых шагов (уже проверен safeNext); в режиме смены — null. */
  next: string | null;
  /** Имя, уже указанное раньше (режим смены). */
  defaultName: string | null;
};

/**
 * «Как к вам обращаться?»: одно поле «Имя», без пояснений и подсказок под полем; ошибка — у поля (пусто, не по правилу —
 * и отказ identity display_name_invalid), прочие отказы — плашкой. Одна главная кнопка «Продолжить» в доке; на шаге входа
 * «Выйти» — в шапке оболочки, в режиме смены — «Назад» в «Мои данные». Введённое остаётся в поле при ошибке (форма на
 * onSubmit, а не на action).
 */
export function WelcomeForm({ mode, next, defaultName }: Props) {
  const form = useActionForm(nameAction);

  return (
    <div className="desktop:mx-auto desktop:max-w-narrow">
      <Stack gap="section">
        {mode.kind === "step" ? (
          <OnboardingHeader step={mode.step} total={mode.total} title={t.title} />
        ) : (
          <PageTitle title={t.title} back={{ href: mode.back, label: t.back }} />
        )}
        <form id={FORM} method="post" onSubmit={form.onSubmit} noValidate>
          <Stack gap="section">
            <TextField
              label={t.name}
              name="name"
              autoComplete="given-name"
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
              // Шире правила (60), чтобы показать ошибку, а не обрезать ввод молча.
              maxLength={120}
              defaultValue={defaultName ?? undefined}
              error={form.fieldErrors.name}
            />
            <HiddenField name="next" value={next ?? ""} />
            {mode.kind === "change" && <HiddenField name="change" value="1" />}
            <FormError error={form.error} atField={Boolean(form.fieldErrors.name)} />
          </Stack>
        </form>
        <ActionDock>
          <Button type="submit" form={FORM} pending={form.pending}>
            {t.submit}
          </Button>
        </ActionDock>
      </Stack>
    </div>
  );
}
