#!/bin/sh
# Сид стенда на VPS (образ web-stand, deploy/vps): единственная строка запуска сида там. CMD образа — с --if-empty
# (senim up), пересев (senim reseed) — без него. exec: остаётся один процесс Node, без обёрток npx, prisma, npm и tsx —
# каждый из них свой процесс Node, а лимит памяти контейнера stand один. Файл сида и хук server-only — те же, что у seed
# в prisma.config.ts (сверяет tools/standinit, TestSeedCommandOneSource).
exec node --import tsx --import ./scripts/server-only-hook.mjs prisma/seed.ts "$@"
