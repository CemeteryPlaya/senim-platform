"use client";

import { useRouter } from "next/navigation";
import { companies } from "@/i18n/ru/companies";
import { Button, Stack } from "@/kit";
import { FormError } from "../../_shell/FormError";
import { useActionForm } from "../../_shell/form";
import { setFeaturedAction } from "./actions";

const t = companies.inspiration.operator;

/**
 * Оператор отмечает работу «В подборку» площадки или убирает из неё. Обратимо — без подтверждения (как в v1). Главная
 * кнопка — только когда другой главной на экране нет (`primary`).
 */
export function FeatureToggle({ itemId, featured, primary }: { itemId: string; featured: boolean; primary: boolean }) {
  const router = useRouter();
  const form = useActionForm(setFeaturedAction, {
    toInput: () => ({ itemId, featured: !featured }),
    onSuccess: () => router.refresh(),
  });
  return (
    <form onSubmit={form.onSubmit} noValidate>
      <Stack>
        <p className="text-body text-muted" aria-live="polite">
          {featured ? t.added : ""}
        </p>
        <FormError error={form.error} />
        <Button type="submit" pending={form.pending} {...(primary ? {} : { variant: "secondary" as const })}>
          {featured ? t.remove : t.add}
        </Button>
      </Stack>
    </form>
  );
}
