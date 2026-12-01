import { ru } from "@/i18n/ru";
import { ButtonLink, PageTitle } from "@/kit";
import { to } from "./_shell/paths";

const t = ru.app.shell;

/**
 * «Страница не найдена»: notFound() из любой страницы под (app) показывает её внутри оболочки (файл лежит рядом с
 * корневым layout группы — node_modules/next/dist/docs, not-found.js). Статус 404 и `noindex` ставит Next. Неизвестные
 * адреса приходят сюда из `[...missing]/page.tsx`.
 */
export default function NotFound() {
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.notFoundTitle} lead={t.notFoundBody} />
      <ButtonLink href={to("/")} className="self-start">
        {t.notFoundAction}
      </ButtonLink>
    </div>
  );
}
