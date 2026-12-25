import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { makeAdmin, makeClient, makeExecutor, makeOperator } from "../../../../../test/factories";
import { freshBrowser } from "../../../../../test/factories/identity";
import { signInAs } from "../../../../../test/factories/session";
import { identityFake } from "../../../../../test/stubs/identity";
import { checkIdentityAction } from "./identity-check-actions";

vi.mock("next/headers", async () => (await import("../../../../../test/factories/identity")).nextHeadersMock);

beforeEach(() => freshBrowser());

describe("checkIdentityAction: полный ИИН — только оператору", () => {
  it("оператор получает номер; гость, покупатель, мастер и администратор — отказ без просмотра", async () => {
    const client = await makeClient();
    const target = { userId: client.id };
    expect(await checkIdentityAction(target)).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    for (const other of [client, await makeExecutor(), await makeAdmin()]) {
      freshBrowser();
      await signInAs(other);
      expect(await checkIdentityAction(target)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    expect(await db.auditEvent.count({ where: { action: "pii.identity_viewed" } })).toBe(0);

    freshBrowser();
    await signInAs(await makeOperator());
    expect(await checkIdentityAction(target)).toMatchObject({ ok: true, data: { iin: identityFake.personIinOf(client.id) } });
    expect(await db.auditEvent.count({ where: { action: "pii.identity_viewed" } })).toBe(1);
  });

  it("чужой вход (не id) отклоняет схема", async () => {
    await signInAs(await makeOperator());
    for (const bad of [{}, { userId: "" }, null]) expect(await checkIdentityAction(bad as never)).toMatchObject({ ok: false, code: "VALIDATION" });
  });
});
