import { isStaleText, Notice, StaleNotice } from "@/kit";

/**
 * Общая ошибка формы; `atField` — тот же текст уже стоит у поля, и второй раз он не нужен. «Сайт обновился…» (вкладка
 * устарела после выкладки, `handleActionError`) — плашка с кнопкой «Обновить» (`StaleNotice`).
 */
export function FormError({ error, atField = false }: { error: string | null; atField?: boolean }) {
  if (!error) return null;
  if (isStaleText(error)) return <StaleNotice />;
  if (atField) return null;
  return (
    <Notice tone="danger" live>
      {error}
    </Notice>
  );
}
