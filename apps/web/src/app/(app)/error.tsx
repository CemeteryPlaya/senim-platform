"use client";

import { useEffect } from "react";
import { shell } from "@/i18n/ru/app/shell";
import { Button, ButtonLink, PageTitle, StaleNotice, useStaleRecovery } from "@/kit";
import { logger } from "@/platform/logger";
import { to } from "./_shell/paths";

const t = shell;

/**
 * Сбой отрисовки экрана нового интерфейса (границы ошибок Next: node_modules/next/dist/docs, error.js). Файл лежит в
 * группе (app) и ловит ошибки страниц внутри оболочки; ошибку самого layout ловит global-error. Текст один и без
 * подробностей — они уходят в журнал. «Повторить» вызывает `retry()` (Next 16: перезапрашивает содержимое границы;
 * `reset()` только сбросил бы состояние ошибки без нового запроса). Одно главное действие — «Повторить», выход на
 * главную — вторая кнопка-ссылка.
 *
 * Вкладка устарела (сайт выложен заново, `<form action={…}>` или `startTransition` без `catch` отдали ошибку сюда):
 * страница перезагружается; если перезагрузка была только что — «Сайт обновился» с кнопкой «Обновить» вместо этого
 * экрана (`retry()` страницу не перезагружает). Пока решение не принято — ничего (`useStaleRecovery`); прочая ошибка
 * рисует экран сбоя сразу, уже в HTML.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const shown = useStaleRecovery(error);
  useEffect(() => {
    logger.error("app.error-boundary", { error });
  }, [error]);

  if (shown === "deciding") return null;
  if (shown === "stale") return <StaleNotice />;
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.errorTitle} lead={t.errorBody} />
      <div className="flex flex-col gap-3 desktop:flex-row">
        <Button onClick={() => retry()}>{t.errorRetry}</Button>
        <ButtonLink href={to("/")} variant="secondary">
          {t.errorHome}
        </ButtonLink>
      </div>
    </div>
  );
}
