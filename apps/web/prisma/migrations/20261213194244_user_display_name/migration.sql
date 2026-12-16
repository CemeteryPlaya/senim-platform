-- Вход «телефон + имя» (спека 2026-12-13, п. 4): имя для обращения — проекция identity (User.display_name).
-- Не юридическое ФИО; пишет его только projectUser.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "displayName" TEXT;
