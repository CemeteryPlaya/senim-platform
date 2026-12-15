"use client";

import { kit as kitTexts } from "@/i18n/ru/app/kit";
import { Button, Stack, TextField } from "@/kit";
import { FormError } from "../_shell/FormError";
import { useActionForm } from "../_shell/form";
import { sampleAction } from "./form-sample-actions";

const t = kitTexts.showcase.formSample;

/** Образец формы на `useActionForm`: подключение через `onSubmit` (не `action={…}`), ошибка у поля, поле не сбрасывается. */
export function FormSample() {
  const form = useActionForm(sampleAction);
  return (
    <form onSubmit={form.onSubmit} noValidate>
      <Stack>
        <TextField label={t.label} name="value" autoComplete="off" error={form.fieldErrors.value} />
        <FormError error={form.error} />
        <Button type="submit" pending={form.pending}>
          {t.submit}
        </Button>
        {/* Вторая кнопка отправки: её name=value доходит до действия, у первой имени нет. */}
        <Button type="submit" name="intent" value="again" variant="secondary" pending={form.pending}>
          {t.submitAgain}
        </Button>
      </Stack>
    </form>
  );
}
