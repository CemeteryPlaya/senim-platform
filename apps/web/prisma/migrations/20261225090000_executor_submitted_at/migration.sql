-- Время последней подачи анкеты мастера (ADR-021): решение оператора принимается только по той подаче, которую он видел.
-- Прежний образ web колонку не читает и не пишет — её заполняет значение по умолчанию. У уже поданных анкет — время создания
-- профиля: точнее не нужно, сравнивается только совпадение.
-- AlterTable
ALTER TABLE "ExecutorProfile" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "ExecutorProfile" SET "submittedAt" = "createdAt";
