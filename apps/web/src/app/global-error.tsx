"use client";

import { shell } from "@/i18n/ru/app/shell";
import { Button, buttonClasses, PageTitle, StaleNotice, useStaleRecovery } from "@/kit";
import { fontVariables } from "@/kit/fonts";
import "./(app)/app.css";

const t = shell;

/**
 * Ошибка в самом корневом layout (граница ошибок Next.js заменяет весь документ, поэтому свои <html> и <body>).
 * Обычные ошибки страниц ловит (app)/error.tsx; сюда попадает то, что сломало оболочку. Главное действие — повторить,
 * выход на главную — вторая кнопка-ссылка. Стили — те же, что у приложения (app.css: классы из src/app/global-error.tsx
 * собираются через `@source`).
 *
 * Устаревшая вкладка (сайт выложен заново; сюда попадает ошибка действия из оболочки — меню профиля, выход): как в
 * (app)/error.tsx — перезагрузка, а если она была только что — «Сайт обновился» с кнопкой «Обновить». Пока решение не
 * принято — пустая страница (`useStaleRecovery`). Прочая ошибка рисует экран сбоя сразу, уже в HTML: если JS не
 * загрузится, «На главную» (обычная ссылка) всё равно есть.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const shown = useStaleRecovery(error);
  return (
    <html lang="ru" className={fontVariables}>
      <body className="bg-canvas text-ink">
        <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-4 py-8">
          {shown === "stale" && <StaleNotice />}
          {shown === "error" && (
            <>
              <PageTitle title={t.errorTitle} lead={t.errorBody} />
              <div className="flex flex-col gap-3 desktop:flex-row">
                <Button onClick={() => retry()}>{t.errorRetry}</Button>
                {/* Обычная ссылка, не next/link: роутер Next при сбое корня может не работать, а полная загрузка главной надёжна. */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a href="/" className={buttonClasses({ variant: "secondary" })}>
                  {t.errorHome}
                </a>
              </div>
            </>
          )}
        </main>
      </body>
    </html>
  );
}
