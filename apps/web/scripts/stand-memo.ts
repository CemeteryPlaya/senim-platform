// Памятка стенда для PayLink: npm run --silent stand:memo (на VPS — senim memo в образе web-stand). Адрес — APP_URL,
// секрет TOTP оператора — STAND_OPERATOR_TOTP_SECRET (без неё — константа сида); переменные проверяет env.ts.
import "dotenv/config";
import { env } from "@/platform/env";
import { logger } from "@/platform/logger";
import { standTotpSecrets } from "@/seed/data";
import { standMemo } from "@/seed/memo";

async function main() {
  const e = env();
  process.stdout.write(await standMemo({ appUrl: e.APP_URL, operatorTotpSecret: standTotpSecrets(e).operator }));
}

main().catch((error: unknown) => {
  logger.error("stand.memo_failed", { error });
  process.exitCode = 1;
});
