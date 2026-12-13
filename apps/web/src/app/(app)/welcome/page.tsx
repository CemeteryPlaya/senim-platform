import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ru } from "@/i18n/ru";
import { nameOf, needsName } from "@/modules/identity";
import { nextStepFor, requireV2User, safeNext, stepWithNext } from "../_shell/auth";
import { onboardingPosition } from "../_shell/onboarding";
import { to } from "../_shell/paths";
import { recallRole } from "../_shell/role-cookie";
import { WelcomeForm } from "./WelcomeForm";

export const metadata: Metadata = { title: ru.app.onboarding.welcome.metaTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

/** «Мои данные» — откуда открывают смену имени и куда после неё возвращаются. */
const MY_DATA = to("/profile/data");

/**
 * «Как к вам обращаться?» (адрес `/welcome`, на него ведут закладки и `next`) — второй шаг после входа: одно поле «Имя».
 * Гость уходит на вход; без согласия — на согласие (барьер requireV2User); имя или ФИО уже есть — дальше (nextStepFor).
 * `?change=1` — смена имени из «Моих данных»: тот же экран в обычной оболочке, «Назад» и возврат — в «Мои данные»;
 * вход и согласие возвращают туда же. Сотрудникам площадки имя не задаётся: страница берёт только заказчика и мастера,
 * остальных requireV2User уводит в их дом без формы.
 */
export default async function WelcomePage({ searchParams }: Props) {
  const params = await searchParams;
  const change = one(params.change) === "1";
  const next = change ? null : safeNext(one(params.next));
  const user = await requireV2User(stepWithNext("/welcome", change ? MY_DATA : next), "CLIENT", "EXECUTOR");
  if (change) return <WelcomeForm mode={{ kind: "change", back: MY_DATA }} next={null} defaultName={nameOf(user)} />;
  if (!needsName(user)) redirect(nextStepFor(user, next, await recallRole()));

  const { step, total } = onboardingPosition("welcome");
  return <WelcomeForm mode={{ kind: "step", step, total }} next={next} defaultName={null} />;
}
