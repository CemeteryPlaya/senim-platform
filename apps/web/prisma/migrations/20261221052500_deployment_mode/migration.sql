-- Метка режима базы (спека запуска в prod 2026-12-17, §4.3): одна строка — stand или prod, её пишет первый старт web
-- (platform/deployment-mode.ts). Только новая таблица: прежний образ web её не читает и работает дальше.
-- IF NOT EXISTS: откат стенда прежним комплектом (pg_restore --clean) оставляет эту таблицу, но не запись о миграции, и
-- следующее обновление упало бы здесь.
-- CreateTable
CREATE TABLE IF NOT EXISTS "DeploymentMode" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentMode_pkey" PRIMARY KEY ("id")
);
