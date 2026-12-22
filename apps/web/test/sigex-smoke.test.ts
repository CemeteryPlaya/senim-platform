import { describe, expect, it, vi } from "vitest";
import { missingDocumentReport } from "../scripts/sigex-smoke";

type SigexTransport = Parameters<typeof missingDocumentReport>[0];

/** Живой SIGEX тесты не вызывают: транспорт поддельный. */
const transport = (run: SigexTransport) => vi.fn<SigexTransport>(run);

describe("смоук SIGEX: ответ о несуществующем документе", () => {
  it("один GET по чужому id того же вида; печатаются статус и message без ИИН", async () => {
    const get = transport(async () => ({ status: 404, body: JSON.stringify({ message: "Document of 900101300123 not found", secret: "x" }) }));
    const lines = await missingDocumentReport(get, "aB3dE5fG7hJ9kL1m");
    expect(get).toHaveBeenCalledTimes(1);
    const { method, path } = get.mock.calls[0][0];
    expect(method).toBe("GET");
    expect(path).toMatch(/^\/api\/[a-z][A-Z]\d[a-z][A-Z]\d[a-z][A-Z]\d[a-z][A-Z]\d[a-z][A-Z]\d[a-z]$/);
    expect(path).not.toContain("aB3dE5fG7hJ9kL1m");
    const text = lines.join("\n");
    expect(text).toContain("HTTP 404");
    expect(text).toContain("not found");
    expect(text).not.toMatch(/900101300123|secret/);
  });

  it.each([
    ["обрыв связи", async () => Promise.reject(new Error("socket hang up")), "socket hang up"],
    ["ответ не JSON", async () => ({ status: 502, body: "<html>" }), "HTTP 502"],
    ["message в ответе нет", async () => ({ status: 200, body: "{}" }), "message: нет"],
  ])("%s — строка отчёта, а не исключение", async (_name, run, expected) => {
    expect((await missingDocumentReport(transport(run), "aB3")).join("\n")).toContain(expected);
  });
});
