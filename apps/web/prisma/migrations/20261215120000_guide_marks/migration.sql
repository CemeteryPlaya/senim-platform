-- Отметки подсказок и прогресса (спека 2026-12-15, §4.6, R7): одна строка на человека и ключ, повтор отметки — без дубля
-- (первичный ключ). Ключи — только перечень modules/guides/keys.ts. Удаление пользователя удаляет его отметки.
-- Сверено с `prisma migrate diff --from-schema <схема HEAD> --to-schema prisma/schema.prisma --script`.
-- CreateTable
CREATE TABLE "GuideMark" (
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuideMark_pkey" PRIMARY KEY ("userId","key")
);

-- AddForeignKey
ALTER TABLE "GuideMark" ADD CONSTRAINT "GuideMark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
