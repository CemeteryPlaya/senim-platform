-- Регистрация документа у SIGEX (спека запуска в prod 2026-12-17, §3.3): id у SIGEX, отметка «данные загружены и
-- сверены», захват на 30 с и отвергнутые подписи. Только новые колонки: таблица не переписывается.
-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "sigexClaimAt" TIMESTAMP(3),
ADD COLUMN     "sigexDocumentId" TEXT,
ADD COLUMN     "sigexRegisteredAt" TIMESTAMP(3),
ADD COLUMN     "sigexRejectedSignIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
