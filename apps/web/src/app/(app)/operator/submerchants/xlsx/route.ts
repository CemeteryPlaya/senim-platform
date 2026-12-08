import { brand } from "@/config/brand";
import { z } from "zod";
import { requireUser, verifySecondFactor } from "@/modules/identity";
import { buildSubmerchantsXlsx } from "@/modules/operator";
import { digitsOnly } from "@/platform/digits";
import { isAppError } from "@/platform/errors";
import { isEnabled } from "@/platform/features";
import { errorResponse, httpStatusOf } from "@/platform/http";
import { logger } from "@/platform/logger";
import { refusalHref, refusalOf, type Refusal } from "../refusal";

/** Код из приложения: шесть цифр; пробелы и прочие знаки («123 456») убираются. Поле длиннее 32 — не код. */
const codeInput = z.object({ code: z.string().max(32).transform(digitsOnly).pipe(z.string().regex(/^\d{6}$/)) });

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Назад на экран реестра с кодом ошибки (303: браузер повторит GET, форма не отправится второй раз). */
const back = (r: Refusal) => new Response(null, { status: 303, headers: { Location: refusalHref(r) } });

/**
 * POST /operator/submerchants/xlsx — файл реестра субмерчантов для платёжного партнёра (ADR-017). Обработчик маршрута, а
 * не Server Action: файл вложением (`attachment`) действие не отдаёт. Порядок: оператор (`requireUser("OPERATOR")`), флаг
 * `submerchantRegistry` (выключен — 404), форма (zod: код из 6 цифр), проверка кода (`verifySecondFactor`), выгрузка.
 *
 * `requireRecentMfa` здесь не вызывается намеренно: код, проверенный в этом же запросе, и есть свежий второй фактор, а
 * `user` прочитан до проверки (`getCurrentUser` кэширован на запрос) — через 5 минут после входа верный код давал бы
 * отказ по кругу. Ссылка с чужого сайта не выгрузит файл: без кода из приложения оператора запрос не проходит.
 *
 * Ошибка кода, второго фактора, неполный реестр и сбой identity или сервера — 303 на экран с кодом ошибки (`?error=…`):
 * форма уходит навигацией, JSON в окне браузера оператору ни к чему. Ошибки входа, роли и флага — `errorResponse`.
 * Успех — файл, не кэшируется; имя — с датой по Алматы.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser("OPERATOR");
    if (!isEnabled("submerchantRegistry")) return new Response(null, { status: httpStatusOf("NOT_FOUND") });
    const form = await request.formData().catch(() => null);
    const input = codeInput.safeParse({ code: form?.get("code") });
    if (!input.success) return back({ error: "code_format" });
    await verifySecondFactor(user, input.data.code);
    const { file } = await buildSubmerchantsXlsx(user);
    // День по Алматы, а не по UTC: ночью по местному времени файл не получает вчерашнюю дату.
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty" }).format(new Date());
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": XLSX,
        "Content-Disposition": `attachment; filename="${brand.slug}-submerchants-${date}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const refusal = refusalOf(e);
    // Непредвиденная ошибка уходит на экран общим текстом, но в лог — как у errorResponse.
    if (!isAppError(e)) logger.error("route failed", { route: "operator.submerchants.xlsx", error: e });
    if (refusal) return back(refusal);
    return errorResponse(e, "operator.submerchants.xlsx");
  }
}
