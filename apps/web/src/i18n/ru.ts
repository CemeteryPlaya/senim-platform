import { ai } from "./ru/ai";
import { app } from "./ru/app";
import { chats } from "./ru/chats";
import { common } from "./ru/common";
import { companies } from "./ru/companies";
import { consent } from "./ru/consent";
import { deal } from "./ru/deal";
import { documents } from "./ru/documents";
import { executor } from "./ru/executor";
import { files } from "./ru/files";
import { identity } from "./ru/identity";
import { landing } from "./ru/landing";
import { legal } from "./ru/legal";
import { materials } from "./ru/materials";
import { notifications } from "./ru/notifications";
import { oneRole } from "./ru/one-role";
import { operator } from "./ru/operator";
import { payments } from "./ru/payments";
import { pwa } from "./ru/pwa";
import { requests } from "./ru/requests";
import { stand } from "./ru/stand";

/**
 * Все тексты интерфейса. В разметке строк нет: только ru.<зона>.<ключ>.
 * Каждая зона — свой файл в ./ru/, чтобы параллельные правки не конфликтовали.
 *
 * Корень `ru` — для серверного кода. Всё, что попадает в браузер (достижимо от файла с "use client"),
 * импортирует листовой модуль: `@/i18n/ru/<зона>` или `@/i18n/ru/app/<экран>`; иначе в JS каждой страницы
 * уедет весь словарь. Следит `client-imports.test.ts`.
 */
export const ru = {
  common,
  identity,
  consent,
  companies,
  requests,
  executor,
  deal,
  payments,
  documents,
  files,
  notifications,
  operator,
  materials,
  ai,
  landing,
  pwa,
  chats,
  /** Публичная оферта и политика конфиденциальности (страницы /offer и /privacy). */
  legal,
  /** Одна роль для новых заказов (ADR-023). */
  oneRole,
  /** Новый интерфейс (v2, /): свои тексты, отдельно от зон v1. */
  app,
  /** Тестовый стенд: строка на экране входа и памятка для платёжного партнёра. */
  stand,
} as const;
