import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";
import { GET } from "./route";

const open = (query: string) => GET(new Request(`http://localhost/api/files/bank/scan.pdf${query}`), { params: Promise.resolve({ key: ["bank", "scan.pdf"] }) });

describe("ссылка на файл", () => {
  it("устарела, без подписи или с чужой подписью — 404 с понятным текстом по-русски, без причины", async () => {
    for (const query of ["", "?exp=1&sig=" + "0".repeat(64), `?exp=${Math.floor(Date.now() / 1000) + 600}&sig=${"0".repeat(64)}`]) {
      const res = await open(query);
      expect(res.status, query).toBe(404);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(ru.files.linkGone);
    }
  });
});
