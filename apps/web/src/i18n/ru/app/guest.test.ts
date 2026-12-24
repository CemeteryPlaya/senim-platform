import { describe, expect, it } from "vitest";
import { ru } from "@/i18n/ru";

const t = ru.app.guest.executor;

describe("склонения профиля мастера", () => {
  it.each([
    [1, "1 год"],
    [2, "2 года"],
    [4, "4 года"],
    [5, "5 лет"],
    [11, "11 лет"],
    [12, "12 лет"],
    [14, "14 лет"],
    [21, "21 год"],
    [22, "22 года"],
    [101, "101 год"],
    [111, "111 лет"],
  ])("стаж %i", (n, years) => {
    expect(t.years(n)).toBe(years);
  });
});

describe("общий список мастеров", () => {
  const l = ru.app.guest.executors;
  it("заголовок «Мастера»; завершённые сделки — из скольких и доля; ни одна не окончена — просто ноль", () => {
    expect(l.title).toBe("Мастера");
    expect(l.statsLine({ successful: 2, ended: 4, successRate: 50 })).toBe("Завершено сделок: 2 из 4 · 50%");
    expect(l.statsLine({ successful: 0, ended: 2, successRate: 0 })).toBe("Завершено сделок: 0 из 2 · 0%");
    expect(l.statsLine({ successful: 1, ended: 1, successRate: 100 })).toBe("Завершено сделок: 1 из 1 · 100%");
    expect(l.statsLine({ successful: 0, ended: 0, successRate: null })).toBe("Завершено сделок: 0");
    expect(l.rating("5", "1 отзыв")).toBe("Оценка 5 · 1 отзыв");
    expect(l.beyond.body(1)).toBe("В списке 1 страница");
    expect(l.beyond.body(5)).toBe("В списке 5 страниц");
  });

  it("нет «комисси», «эскроу», «демо», «отклик» (и «платформ» — общий сторож ниже)", () => {
    expect(JSON.stringify(l) + l.statsLine({ successful: 1, ended: 1, successRate: 100 }) + l.emptyForRequest.title("Комфорт") + l.forRequest(7)).not.toMatch(/комисси|эскроу|демо|отклик|платформ/i);
  });
});

describe("приглашение мастера", () => {
  it("уровень, а не «ценовая группа»", () => {
    const all = JSON.stringify(t.invite) + t.invite.otherSegment("Эконом", "Комфорт");
    expect(all).not.toMatch(/ценов/i);
    expect(all).toContain("уровня «Эконом»");
  });
});

describe("шапка профиля мастера", () => {
  it("«Завершено сделок», у процента — из скольких", () => {
    expect(t.stats.completed).toBe("Завершено сделок");
    expect(t.stats.percent(93)).toBe("93%");
    expect(t.stats.ofEnded(13, 14)).toBe("Завершено 13 из 14");
  });

  it("подпись отзыва — как выбрал покупатель; итог сделки — «Завершена» или «Не состоялась»", () => {
    expect(t.reviewSignature("Айгерим")).toBe("— Айгерим");
    expect(t.reviewSignature("А.")).toBe("— А.");
    expect(t.outcome).toEqual({ success: "Завершена", failed: "Не состоялась" });
  });

  it("в текстах гостевых экранов и входа нет слова «платформа» (кроме юридических текстов, которых здесь нет)", () => {
    const all = JSON.stringify(ru.app.guest) + JSON.stringify(ru.app.login) + JSON.stringify(ru.app.onboarding) + JSON.stringify(ru.app.shell);
    expect(all).not.toMatch(/платформ/i);
    expect(ru.app.guest.about.services.buyerLabel).toBe("Если вы покупатель");
    expect(ru.app.guest.about.services.masterLabel).toBe("Если вы мастер");
  });
});

describe("склонения каталога", () => {
  const c = ru.app.guest.catalog;
  it.each([
    [1, "Найдена 1 работа", "1 отзыв", "В каталоге 1 страница"],
    [2, "Найдено 2 работы", "2 отзыва", "В каталоге 2 страницы"],
    [5, "Найдено 5 работ", "5 отзывов", "В каталоге 5 страниц"],
    [11, "Найдено 11 работ", "11 отзывов", "В каталоге 11 страниц"],
    [21, "Найдена 21 работа", "21 отзыв", "В каталоге 21 страница"],
    [24, "Найдено 24 работы", "24 отзыва", "В каталоге 24 страницы"],
  ])("%i", (n, found, reviews, pages) => {
    expect(c.found(n)).toBe(found);
    expect(c.reviews(n)).toBe(reviews);
    expect(c.pagesInCatalogue(n)).toBe(pages);
  });
});
