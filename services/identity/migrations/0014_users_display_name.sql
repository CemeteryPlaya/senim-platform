-- +goose Up

-- Имя для обращения (спека входа «телефон + имя», 2026-12-13, п. 4): человек называет себя на
-- первом шаге входа, ФИО и ИИН — позже, при заключении оферты. Это не юридическое ФИО:
-- хранится в users (а не в persons) — User строится из строки users без join. Правило имени
-- (1–60 кодовых единиц UTF-16, хотя бы одна буква, без управляющих и форматных символов)
-- проверяет код сервиса (displayName, kzid.go); NULL — имени нет.
ALTER TABLE users ADD COLUMN display_name text;

-- +goose Down
ALTER TABLE users DROP COLUMN display_name;
