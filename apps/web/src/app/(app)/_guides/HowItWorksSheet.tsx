"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { guides as text } from "@/i18n/ru/app/guides";
import { Dialog, handleActionError, isStaleAction, List, ListRow, Sheet, toast, toastActionError } from "@/kit";
import { logger } from "@/platform/logger";
import { to } from "../_shell/paths";
import { guidesStateAction, markGuideAction, unmarkGuidesOffAction } from "./actions";
import { useGuides } from "./GuideContext";
import { GuideSafe } from "./GuideSafe";
import type { GuideRole, GuideShow } from "./queue";
import type { GuideRuntimeProps } from "./runtime";

export type HowItWorksSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Кнопка, открывшая лист: на неё возвращается фокус (лист открыт программно, без `trigger`). */
  returnFocusTo: RefObject<HTMLElement | null>;
};

/**
 * Ручной запуск из листа: что показать и код `runtime`; `id` — новый показ (новый `key`), даже того же сценария; `at` —
 * адрес, где его запустили (переход его снимает).
 */
type Launch = { id: number; at: string; role: GuideRole; show: GuideShow; Runtime: ComponentType<GuideRuntimeProps> };

/**
 * Лист «Как это работает» (спека 2026-12-15, §4.4, R10). Код листа грузится при первом нажатии на кнопку. Пункты:
 * 1. «Показать подсказки этого экрана» — если у экрана есть сценарий (контекст подсказок): запуск без учёта отметок;
 * 2. «Как работает сервис» — знакомство роли;
 * 3. «Помощь и вопросы» — `/help`;
 * 4. «Не показывать подсказки» / «Показывать подсказки снова» — настройка человека (отметка `guides:off`).
 *
 * Пункты 1 и 2: лист закрывается, `runtime` (`import()`) ждёт, пока лист уйдёт из DOM, — двух окон сразу не бывает.
 * Пункт 4 на экране без `GuideMount` появляется после ответа `guidesStateAction`; сбой — пункт молча не показывается.
 * Переключатель — действие человека: сбой через `handleActionError` (устаревшая вкладка — перезагрузка). Переход на
 * другой адрес закрывает лист и снимает запущенный из него показ (он живёт в оболочке и пережил бы смену экрана).
 */
export function HowItWorksSheet({ open, onOpenChange, returnFocusTo }: HowItWorksSheetProps) {
  const guides = useGuides();
  const pathname = usePathname();
  const openedAt = useRef(pathname);
  const [fetchedOff, setFetchedOff] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const known = guides !== null && (guides.screen !== null || guides.offChoice !== null);

  // Лист открыт на одном адресе, а человек ушёл на другой («Помощь и вопросы», «Назад»): лист закрывается. Показ,
  // запущенный из листа, — того адреса, где его запустили: на новом экране он мог бы найти одноимённую цель.
  useEffect(() => {
    if (open && pathname !== openedAt.current) onOpenChange(false);
    if (!open) openedAt.current = pathname;
    // Сброс по переходу (адрес меняет роутер, не этот компонент); `launch` в зависимостях — и для запуска, чей код
    // догрузился уже после перехода. Лишняя отрисовка — одна и только при переходе.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (launch && launch.at !== pathname) setLaunch(null);
  }, [open, pathname, onOpenChange, launch]);

  // Экран без подсказок: что показать в пункте 4, спрашиваем у сервера (один вызов на открытие).
  useEffect(() => {
    if (!open || known) return;
    let alive = true;
    guidesStateAction().then(
      (result) => {
        if (alive && result.ok) setFetchedOff(result.data.off);
      },
      (error: unknown) => {
        // Пункт 4 просто не появится. Устаревшая вкладка — даже без записи в журнал.
        if (!isStaleAction(error)) logger.warn("guides.state_action.failed", { error });
      },
    );
    return () => {
      alive = false;
    };
  }, [open, known]);

  if (!guides) return null;
  const off: boolean | null = guides.offChoice ?? guides.screen?.off ?? fetchedOff;
  const scenario = guides.screen?.scenario ?? null;

  // Сценарий экрана — словами экрана, знакомство — роли человека: у идущего в мастера они разные.
  const start = (show: GuideShow, role: GuideRole) => {
    onOpenChange(false);
    import("./runtime").then(
      ({ GuideRuntime }) => setLaunch((was) => ({ id: (was?.id ?? 0) + 1, at: pathname, role, show, Runtime: GuideRuntime })),
      (error: unknown) => logger.warn("guides.runtime.load_failed", { error }),
    );
  };

  const toggle = async () => {
    if (pending || off === null) return;
    const next = !off;
    setPending(true);
    try {
      const result = next ? await markGuideAction("guides:off") : await unmarkGuidesOffAction();
      if (result.ok) guides.setOffChoice(next);
      else toast.error(result.error);
    } catch (error) {
      // Устаревшая вкладка: перезагрузка (`null`) или, если она была только что, тост с «Обновить»; прочее — «Не удалось…».
      const view = handleActionError(error);
      if (view) toastActionError(view);
    } finally {
      setPending(false);
    }
  };

  const body = (
    <List>
      {scenario && <ListRow label={text.sheet.screen} onSelect={() => start({ kind: "scenario", scenario, manual: true }, guides.screen?.role ?? guides.role)} />}
      <ListRow label={text.sheet.intro} onSelect={() => start({ kind: "intro", role: guides.role, manual: true }, guides.role)} opensDialog />
      <ListRow label={text.sheet.help} href={to("/help")} />
      {off !== null && <ListRow label={off ? text.sheet.on : text.sheet.off} onSelect={() => void toggle()} chevron={false} />}
    </List>
  );
  const common = { open, onOpenChange, title: text.sheet.title, returnFocusTo };
  return (
    <>
      {guides.device === "mobile" ? <Sheet {...common}>{body}</Sheet> : <Dialog {...common}>{body}</Dialog>}
      {launch && (
        <GuideSafe key={launch.id} where="launch">
          <launch.Runtime device={guides.device} role={launch.role} show={launch.show} />
        </GuideSafe>
      )}
    </>
  );
}
