import type { Metadata } from "next";
import { ru } from "@/i18n/ru";
import { mayActAsBuyer } from "@/modules/identity";
import { buyerHistory } from "@/modules/requests";
import { getTheme } from "@/kit/theme";
import { getDevice } from "@/platform/device";
import { features } from "@/platform/features";
import { GuideMount } from "../../_guides/GuideMount";
import { pendingMilestones } from "../../_guides/milestones";
import { guideProps } from "../../_guides/screen";
import { masterReadiness, profileReady } from "../../_home/master-home";
import { masterStatusOf, requireV2User } from "../../_shell/auth";
import { moreFor } from "../../_shell/nav";
import { to } from "../../_shell/paths";
import { readinessInput } from "../../executor/_parts/readiness";
import { READINESS_MARK, readinessSeen, readinessView } from "../../executor/_parts/readiness-view";
import { ProfileView } from "../_parts/ProfileView";
import { profileModel } from "../_parts/profile-view";

export const metadata: Metadata = { title: ru.app.profile.metaTitle };

/**
 * «Профиль» — последняя вкладка любой роли. Нужен только вошедший с пройденными первыми шагами (любая роль: оператору
 * и замерщику показываются имя, телефон, тема и выход). Выход на телефоне живёт здесь: в мобильной оболочке меню профиля нет.
 * Здесь же — разделы роли, которым нет места во вкладках (`moreFor`: «Вдохновение» покупателя за флагом inspiration).
 * Одобренному мастеру (спека 2026-12-15, §4.5, §4.2) — готовность профиля над его разделами, сценарий `master-profile` и
 * «Готово» («Профиль готов» — при готовности 100%, «Первая оплата за работу»). Главного действия на экране нет.
 */
export default async function ProfilePage() {
  const user = await requireV2User(to("/profile"));
  const device = await getDevice();
  const master = user.role === "EXECUTOR" && masterStatusOf(user) === "approved";
  const readiness = master ? readinessInput(user) : null;
  const [theme, history, mayBuy, ready, guides] = await Promise.all([
    getTheme(),
    // История — только у покупателя: у мастера buyerHistory отказывает (FORBIDDEN), а экран остаётся прежним.
    user.role === "CLIENT" ? buyerHistory(user) : undefined,
    user.role === "EXECUTOR" && mayActAsBuyer(user),
    readiness,
    master && readiness
      ? guideProps(user, {
          device,
          scenario: "master-profile",
          keep: [READINESS_MARK],
          milestones: async (state) => pendingMilestones(user, state, { role: "EXECUTOR", profileReady: profileReady(await readiness) }),
        })
      : null,
  ]);
  // Главного действия на экране нет: у следующего шага всегда ссылка. На 100% блока нет.
  const r = ready && masterReadiness({ ...ready, primaryHref: null });
  return (
    <>
      <ProfileView
        model={profileModel(user, history, moreFor(user.role, features()), mayBuy)}
        theme={theme}
        device={device}
        readiness={r && r.percent < 100 ? readinessView(r) : null}
        readinessSeen={readinessSeen(guides)}
      />
      {guides && <GuideMount {...guides} />}
    </>
  );
}
