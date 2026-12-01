import { describe, expect, it } from "vitest";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import nextConfig from "../next.config";

/**
 * Переадресация старых адресов нового интерфейса (`/v2/...`) на корневые (спека 5.8, Review Focus 1). Правила из
 * next.config.ts проверяются тем же сопоставлением, что у сервера Next (buildCustomRoute и prepareDestination из
 * resolve-routes): адрес → куда ведёт и с каким кодом. Якорь (`#x`) браузер переносит сам — его проверяет e2e
 * (e2e-v2/redirects.spec.ts).
 */
type Redirect = { source: string; destination: string; permanent?: boolean; statusCode?: number };

async function rules(): Promise<{ rule: Redirect; match: ReturnType<typeof buildCustomRoute>["match"] }[]> {
  const list = ((await nextConfig.redirects?.()) ?? []) as Redirect[];
  return list.map((rule) => ({ rule, match: buildCustomRoute("redirect", rule).match }));
}

/** Куда переадресует адрес (путь со строкой запроса) и с каким постоянством; `null` — ни одно правило не подошло. */
async function redirectOf(url: string): Promise<{ to: string; permanent: boolean } | null> {
  const parsed = new URL(url, "http://x");
  const query = Object.fromEntries(parsed.searchParams);
  for (const { rule, match } of await rules()) {
    const params = match(parsed.pathname);
    if (!params) continue;
    const { parsedDestination } = prepareDestination({ appendParamsToQuery: false, destination: rule.destination, params, query });
    const search = new URLSearchParams(parsedDestination.query as Record<string, string>).toString();
    return { to: `${parsedDestination.pathname}${search ? `?${search}` : ""}`, permanent: rule.permanent === true };
  }
  return null;
}

describe("переадресация /v2 на корневые адреса", () => {
  it.each([
    // `/v2/` сервер сначала приводит к `/v2` (конечный «/», trailingSlash: false) — проверяет e2e.
    ["/v2", "/"],
    ["/v2/deals/42", "/deals/42"],
    ["/v2/deals/42?tab=money", "/deals/42?tab=money"],
    ["/v2/deals/42/money?tab=money&f=a", "/deals/42/money?tab=money&f=a"],
    ["/v2?next=%2Fdeals%2F1", "/?next=%2Fdeals%2F1"],
    ["/v2/operator/disputes/7", "/operator/disputes/7"],
    ["/v2/d/abc123/pdf", "/d/abc123/pdf"],
    // Закодированные «/» и «\» остаются закодированными: Location не становится «//host» (чужой сайт).
    ["/v2/%2F%2Fexample.com", "/%2F%2Fexample.com"],
    ["/v2/%5Cexample.com", "/%5Cexample.com"],
  ])("%s → %s, постоянная (308)", async (from, to) => {
    expect(await redirectOf(from)).toEqual({ to, permanent: true });
  });

  it.each(["/v2x", "/v2x/deals", "/v22/deals", "/api/v2/healthz", "/api/v2/deals/1", "/deals/42", "/", "/about/v2"])("%s — без переадресации", async (path) => {
    expect(await redirectOf(path)).toBeNull();
  });
});
