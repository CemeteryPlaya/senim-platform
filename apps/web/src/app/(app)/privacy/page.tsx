import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { getDevice } from "@/platform/device";
import { LegalDocumentView } from "../_legal/LegalDocumentView";

const doc = ru.legal.privacy;

/** Публичная страница: индексируется и есть в sitemap.xml (src/app/sitemap.ts). */
export const metadata: Metadata = { title: doc.title, robots: { index: true, follow: true } };

/**
 * Документ площадки без входа: гостю, вошедшему и человеку на шагах после входа (барьер первых шагов не вызывается —
 * Review Focus 2: из текста согласия документ открывается, а не уводит обратно на шаг).
 */
export default async function PrivacyPage() {
  return <LegalDocumentView doc={doc} path="/privacy" device={await getDevice()} />;
}
