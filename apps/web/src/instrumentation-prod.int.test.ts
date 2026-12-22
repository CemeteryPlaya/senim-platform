import { afterEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { DEFAULT_FURNITURE_TYPES } from "@/verticals/furniture";
import { register } from "./instrumentation";

// Весь набор переменных prod в тесте не собрать (нужны реквизиты компании): режим подменяется на входе проверки базы.
vi.mock("@/platform/deployment-mode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/deployment-mode")>();
  const asProd: typeof actual.assertDeploymentMode = (_appEnv, fillEmptyProd) => actual.assertDeploymentMode("prod", fillEmptyProd);
  return { ...actual, assertDeploymentMode: asProd };
});

const runtime = process.env.NEXT_RUNTIME;
afterEach(() => {
  delete (globalThis as { senimDocumentsPort?: unknown }).senimDocumentsPort;
  if (runtime === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = runtime;
});

it("первый старт боевого сайта на пустой базе создаёт типы мебели — те же, что у сида стенда", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  await register();
  expect(await db.deploymentMode.findMany({ select: { mode: true } })).toEqual([{ mode: "prod" }]);
  expect((await db.furnitureType.findMany({ orderBy: { sortOrder: "asc" } })).map((x) => x.slug)).toEqual(DEFAULT_FURNITURE_TYPES.map((x) => x.slug));
});
