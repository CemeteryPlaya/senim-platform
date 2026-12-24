import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { makeClient, makeExecutor } from "../../../test/factories";
import { makeOpenRequest } from "../../../test/factories/requests";
import { listIncomingRequests, listMyRequests } from "./index";

describe("обложка заявки в списках покупателя и мастера", () => {
  it("уменьшенная копия первого фото; у файла без копии (загружен раньше) — сам файл", async () => {
    const client = await makeClient();
    const withPhoto = async (name: string, previewKey: string | null) => {
      const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
      await db.storedFile.create({
        data: { storageKey: `request_room/2026/12/${name}.jpg`, previewKey, provider: "local", purpose: "REQUEST_ROOM", contentType: "image/jpeg", size: 1, sha256: "x", uploadedById: client.id, requestId },
      });
      return requestId;
    };
    const fresh = await withPhoto("fresh", "request_room/2026/12/fresh.preview.jpg");
    const old = await withPhoto("old", null);
    const srcOf = (list: { id: string; cover: { src: string } | null }[], id: string) => list.find((r) => r.id === id)?.cover?.src;

    for (const list of [await listMyRequests(client), await listIncomingRequests(await makeExecutor({ segment: "COMFORT" }))]) {
      expect(srcOf(list, fresh)).toContain("/request_room/2026/12/fresh.preview.jpg?");
      expect(srcOf(list, old)).toContain("/request_room/2026/12/old.jpg?");
    }
  });
});
