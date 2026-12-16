import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { getDevice } from "@/platform/device";
import { requireV2User, safeNext, stepWithNext } from "../_shell/auth";
import { EmailFlow } from "./EmailFlow";
import { CONTACTS_HREF, parseEmailStep } from "./steps";

export const metadata: Metadata = { title: ru.app.onboarding.email.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * Почта: адрес и код из письма. Не шаг входа (спека входа «телефон + имя», п. 5): экран в обычной оболочке, без «Шаг N
 * из M»; «Назад» — туда, откуда пришли (`next`, проверенный safeNext), по умолчанию — «Контакты» профиля. Первый ввод и
 * смена — один экран: заголовок по тому, подтверждена ли почта сейчас. Гость уходит на вход с возвратом сюда, без
 * согласия или имени — на них (барьер requireV2User). Почта — у сторон сделки: сотрудника площадки requireV2User уводит
 * в его дом.
 */
export default async function EmailPage({ searchParams }: Props) {
  const params = await searchParams;
  const next = safeNext(one(params.next));
  const user = await requireV2User(stepWithNext("/email", next), "CLIENT", "EXECUTOR");
  const back = next ? { href: next, label: ru.app.onboarding.email.back } : { href: CONTACTS_HREF, label: ru.app.profile.emailChange.back };

  return <EmailFlow step={parseEmailStep(one(params.step))} next={next} back={back} change={user.emailVerified} device={await getDevice()} />;
}
