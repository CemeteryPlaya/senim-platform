import { describe, expect, it } from "vitest";
import { db } from "./db";
import { assertDeploymentMode } from "./deployment-mode";

const rows = () => db.deploymentMode.findMany({ select: { id: true, mode: true } });
const mark = (mode: string) => db.deploymentMode.create({ data: { mode } });
const createUser = () => db.user.create({ data: { phone: "+77010000001", role: "CLIENT", roles: ["CLIENT"] } });
const furnitureType = () => db.furnitureType.create({ data: { slug: "kitchen", name: "Кухня" } });

const UNMARKED = "база не пуста и без метки режима: в prod нужна пустая база";
const PROD_BASE = "база боевого режима: запуск в режиме стенда запрещён";
const STAND_BASE = "база стенда: в prod нужна пустая база";

describe("assertDeploymentMode", () => {
  it.each([
    ["dev", "stand"],
    ["staging", "stand"],
    ["prod", "prod"],
  ] as const)("empty table records mode: %s на пустой базе пишет %s, повторный старт проходит и строку не меняет", async (appEnv, mode) => {
    await assertDeploymentMode(appEnv);
    const first = await db.deploymentMode.findMany();
    expect(first).toMatchObject([{ id: 1, mode }]);
    await assertDeploymentMode(appEnv);
    expect(await db.deploymentMode.findMany()).toEqual(first);
  });

  it("нынешний стенд: база с людьми и без метки при staging получает stand", async () => {
    await createUser();
    await assertDeploymentMode("staging");
    expect(await rows()).toEqual([{ id: 1, mode: "stand" }]);
  });

  it.each([
    ["с пользователем", createUser],
    ["только со справочником", furnitureType],
  ])("prod on unmarked non-empty base refuses: база %s — отказ, метка не пишется", async (_name, fill) => {
    await fill();
    await expect(assertDeploymentMode("prod")).rejects.toThrow(UNMARKED);
    expect(await rows()).toEqual([]);
  });

  it("боевая база с людьми: повторный старт prod проходит", async () => {
    await mark("prod");
    await createUser();
    await expect(assertDeploymentMode("prod")).resolves.toBeUndefined();
  });

  it.each(["staging", "dev"] as const)("prod base refuses %s", async (appEnv) => {
    await mark("prod");
    await expect(assertDeploymentMode(appEnv)).rejects.toThrow(PROD_BASE);
    expect(await rows()).toEqual([{ id: 1, mode: "prod" }]);
  });

  it("stand base refuses prod — и пустая", async () => {
    await mark("stand");
    await expect(assertDeploymentMode("prod")).rejects.toThrow(STAND_BASE);
    expect(await rows()).toEqual([{ id: 1, mode: "stand" }]);
  });

  it("неизвестное значение метки — отказ в любом режиме", async () => {
    await mark("PROD ");
    await expect(assertDeploymentMode("staging")).rejects.toThrow(PROD_BASE);
    await expect(assertDeploymentMode("prod")).rejects.toThrow(STAND_BASE);
  });

  it("concurrent first start writes one row: одинаковый режим — проходят все", async () => {
    await Promise.all(Array.from({ length: 8 }, () => assertDeploymentMode("prod")));
    expect(await rows()).toEqual([{ id: 1, mode: "prod" }]);
  });

  it("concurrent first start writes one row: стенд и prod разом — проходит один режим, другой отказывает", async () => {
    for (let round = 0; round < 10; round++) {
      await db.deploymentMode.deleteMany();
      const [stand, prod] = await Promise.allSettled([assertDeploymentMode("staging"), assertDeploymentMode("prod")]);
      const [row, ...rest] = await rows();
      expect(rest).toEqual([]);
      expect([stand.status, prod.status]).toEqual(row?.mode === "prod" ? ["rejected", "fulfilled"] : ["fulfilled", "rejected"]);
    }
  });

  it("таблицы нет (миграции не применены): staging и prod — отказ с подсказкой; dev стартует — боевой такая база быть не может", async () => {
    await db.$executeRaw`ALTER TABLE "DeploymentMode" RENAME TO "DeploymentMode_off"`;
    try {
      await expect(assertDeploymentMode("staging")).rejects.toThrow(/DeploymentMode.*prisma migrate deploy/);
      await expect(assertDeploymentMode("prod")).rejects.toThrow(/DeploymentMode.*prisma migrate deploy/);
      await expect(assertDeploymentMode("dev")).resolves.toBeUndefined();
    } finally {
      await db.$executeRaw`ALTER TABLE "DeploymentMode_off" RENAME TO "DeploymentMode"`;
    }
  });
});
