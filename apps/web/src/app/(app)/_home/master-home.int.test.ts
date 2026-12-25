import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ru } from "@/i18n/ru";
import { formatMoney } from "@/kit";
import { proposePrice, sendOffer } from "@/modules/requests";
import { makeClient, makeExecutor } from "../../../../test/factories";
import { freshBrowser } from "../../../../test/factories/identity";
import { makeOpenRequest, offerInput } from "../../../../test/factories/requests";
import { signInAs } from "../../../../test/factories/session";

vi.mock("next/headers", async () => (await import("../../../../test/factories/identity")).nextHeadersMock);

const { MasterHome } = await import("./MasterHome");

beforeEach(() => freshBrowser({ "user-agent": "vitest" }));

it("покупатель назвал свою цену: главная мастера показывает её и ведёт отвечать", async () => {
  const client = await makeClient();
  const executor = await makeExecutor({ segment: "COMFORT" });
  const requestId = await makeOpenRequest(client, { segment: "COMFORT" });
  const { offerId } = await sendOffer(executor, offerInput(requestId, 300_000));
  await signInAs(executor);
  const render = async () => renderToStaticMarkup(await MasterHome({ user: executor, status: "approved", device: "mobile" }));
  const counter = ru.app.masterRequests.home.now.counter;
  expect(await render()).not.toContain(counter.action);

  await proposePrice(client, { offerId, amountKzt: 250_000 });
  const out = await render();
  expect(out.replaceAll("&nbsp;", " ")).toContain(formatMoney(250_000_00n));
  expect(out).toMatch(new RegExp(`<a [^>]*data-primary-action[^>]*href="/executor/requests/${requestId}"[^>]*>${counter.action}`));
});
