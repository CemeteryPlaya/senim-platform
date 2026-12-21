-- Метка режима базы (спека запуска в prod 2026-12-17, §4.3): одна строка — stand или prod, её пишет первый старт web
-- (platform/deployment-mode.ts). Только новая таблица: прежний образ web её не читает и работает дальше.
-- CreateTable
CREATE TABLE "DeploymentMode" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentMode_pkey" PRIMARY KEY ("id")
);
