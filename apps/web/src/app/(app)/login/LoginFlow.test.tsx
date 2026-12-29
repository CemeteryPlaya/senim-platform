import { afterEach, describe, expect, it, vi } from "vitest";
import { count, hasClass, html, text } from "@/kit/test-utils";
import { ru } from "@/i18n/ru";
import { CodeStep, PhoneStep, RoleStep } from "./LoginFlow";


const t = ru.app.login.code;
const NOW = Date.UTC(2026, 10, 13, 10, 0, 0);

afterEach(() => {
  vi.useRealTimers();
});

describe("CodeStep: поле → «Войти» → повтор; к номеру — «Назад»", () => {
  type Sent = Parameters<typeof CodeStep>[0]["sent"];
  const sent: Sent = { phone: "+7 700 000 66 01", shownCode: "123456", retryAt: NOW + 60_000, notice: "none" };
  const render = (over: Partial<Sent> = {}, device: "mobile" | "desktop" = "mobile") => (
    <CodeStep next={null} device={device} sent={{ ...sent, ...over }} onResent={() => {}} />
  );
  const at = (out: string, needle: string) => {
    const i = out.indexOf(needle);
    if (i < 0) throw new Error(`нет в разметке: ${needle}`);
    return i;
  };

  it("во время отсчёта повтор — строка текста: единственная кнопка — «Войти» в доке", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render());
    expect(count(out, "<button")).toBe(1);
    expect(out.slice(out.indexOf("data-action-dock"))).toContain(t.submit);
    expect(text(render())).toContain(t.resendIn(60));
  });

  it("телефон: поле, повтор, док последним; ссылки «Изменить номер» нет — к номеру ведёт «Назад»", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render());
    expect(at(out, 'name="code"')).toBeLessThan(at(out, "data-resend-code"));
    expect(at(out, "data-resend-code")).toBeLessThan(at(out, "data-action-dock"));
    expect(out).not.toContain("Изменить номер");
    expect(count(out, 'href="/login?step=phone')).toBe(1);
    expect(out).toContain(t.backLabel);
  });

  it("компьютер: «Войти» над повтором", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render({}, "desktop"));
    expect(at(out, 'name="code"')).toBeLessThan(at(out, "data-action-dock"));
    expect(at(out, "data-action-dock")).toBeLessThan(at(out, "data-resend-code"));
  });

  it("тихая строка о публичной оферте у «Войти»: телефон — над доком, компьютер — сразу под ним; ссылка на /offer", () => {
    vi.useFakeTimers({ now: NOW });
    expect(t.terms.before + t.terms.link).toBe("Входя, вы принимаете публичную оферту");
    const mobile = html(render());
    expect(at(mobile, "data-resend-code")).toBeLessThan(at(mobile, "data-login-terms"));
    expect(at(mobile, "data-login-terms")).toBeLessThan(at(mobile, "data-action-dock"));
    const desktop = html(render({}, "desktop"));
    expect(at(desktop, "data-action-dock")).toBeLessThan(at(desktop, "data-login-terms"));
    expect(at(desktop, "data-login-terms")).toBeLessThan(at(desktop, "data-resend-code"));
    for (const out of [mobile, desktop]) {
      const line = out.slice(out.lastIndexOf("<p", at(out, "data-login-terms")), out.indexOf("</p>", at(out, "data-login-terms")));
      expect(hasClass(line, "text-sub")).toBe(true);
      expect(hasClass(line, "text-muted")).toBe(true);
      // Новая вкладка: уход со страницы стёр бы номер и отправленный код (они живут только в памяти страницы).
      const link = line.match(/<a [^>]*href="\/offer"[^>]*>.*?<\/a>/)?.[0] ?? "";
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
      expect(link).toContain(`>${t.terms.link}<span class="sr-only">`);
      expect(link).toContain(ru.app.kit.externalHint);
      expect(hasClass(line.match(/<a [^>]*>/)?.[0] ?? "", "min-h-control")).toBe(true);
      // Одна главная кнопка: строка — не действие.
      expect(count(out, "data-primary-action")).toBe(1);
    }
  });

  it("подпись поля кода — только для диктора: поле одно, его называет заголовок", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render());
    expect(out).toMatch(new RegExp(`<label for="[^"]+" class="sr-only">${t.label}</label>`));
  });

  it("плашка кода: только «Ваш код: NNNNNN» одной строкой с tabular-nums, без пояснения про SMS; один h1; счётчика шагов нет", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render());
    expect(out).toContain(`<span class="block tabular-nums">${t.shownCode("123456")}</span>`);
    expect(out).not.toMatch(/не отправляются/);
    expect(count(out, "<h1")).toBe(1);
    expect(count(out, "data-primary-action")).toBe(1);
    expect(out).not.toMatch(/Шаг \d из|Анкета|progressbar/);
  });

  it("код на экране — значит, тестовый стенд: строка «не вводите настоящие данные»; без кода на экране её нет", () => {
    vi.useFakeTimers({ now: NOW });
    const out = html(render());
    expect(text(render())).toContain(ru.stand.notRealData);
    // Строка — сразу после плашки кода и до поля кода; главное действие по-прежнему одно.
    expect(at(out, t.shownCode("123456"))).toBeLessThan(at(out, ru.stand.notRealData));
    expect(at(out, ru.stand.notRealData)).toBeLessThan(at(out, 'name="code"'));
    expect(count(out, "data-primary-action")).toBe(1);
    expect(text(render({ shownCode: null }))).not.toContain(ru.stand.notRealData);
  });

  it("код уже был отправлен — пояснение; новый отправлен — «Отправили новый код»", () => {
    vi.useFakeTimers({ now: NOW });
    expect(text(render({ notice: "alreadySent", shownCode: null }))).toContain(t.alreadySent);
    expect(text(render({ notice: "resent" }))).toContain(t.resent);
    expect(text(render())).not.toContain(t.alreadySent);
  });
});

describe("PhoneStep: зачем номер и где политика", () => {
  const phone = ru.app.login.phone;
  const render = (device: "mobile" | "desktop") => html(<PhoneStep next={null} device={device} phone={undefined} onSent={() => {}} />);

  it("тихая строка у кнопки: телефон — над доком, компьютер — под ним; политика — ссылкой в новой вкладке", () => {
    expect(phone.privacy.before + phone.privacy.link).toBe(
      "Номер нужен, чтобы прислать код и открыть учётную запись. Как мы обращаемся с данными — в политике конфиденциальности",
    );
    const [mobile, desktop] = [render("mobile"), render("desktop")];
    expect(mobile.indexOf("data-login-terms")).toBeGreaterThan(mobile.indexOf('name="phone"'));
    expect(mobile.indexOf("data-login-terms")).toBeLessThan(mobile.indexOf("data-action-dock"));
    expect(desktop.indexOf("data-login-terms")).toBeGreaterThan(desktop.indexOf("data-action-dock"));
    for (const out of [mobile, desktop]) {
      expect(out).toContain(phone.privacy.before);
      const link = out.match(/<a [^>]*href="\/privacy"[^>]*>.*?<\/a>/)?.[0] ?? "";
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
      expect(link).toContain(`>${phone.privacy.link}<span class="sr-only">`);
      expect(hasClass(link, "min-h-control")).toBe(true);
      // Уведомление, а не согласие: отметок и второй главной кнопки нет.
      expect(out).not.toContain('type="checkbox"');
      expect(count(out, "data-primary-action")).toBe(1);
    }
  });
});

describe("RoleStep: покупатель или мастер", () => {
  const role = ru.app.login.role;

  /** Отмеченная карточка: значение радио с атрибутом checked. */
  const checkedValue = (out: string) =>
    /<input[^>]*value="(\w+)"[^>]*checked=""|<input[^>]*checked=""[^>]*value="(\w+)"/.exec(out)?.slice(1).find(Boolean);

  it("по умолчанию выбран «Я покупатель»; у карточек только подписи, без описаний", () => {
    const out = html(<RoleStep role="client" next={null} />);
    expect(checkedValue(out)).toBe("client");
    expect(count(out, 'checked=""')).toBe(1);
    for (const piece of [role.title, role.client, role.executor]) expect(text(<RoleStep role="client" next={null} />)).toContain(piece);
    expect(out).not.toContain("-description");
  });

  it("имя группы для диктора — вопрос шага; видимой подписи группы нет", () => {
    const out = html(<RoleStep role="client" next={null} />);
    expect(out).toContain(`<legend class="sr-only">${role.title}</legend>`);
    expect(out.match(/<legend/g)).toHaveLength(1);
  });

  it("выбор из cookie или адреса — «Я мастер»", () => {
    expect(checkedValue(html(<RoleStep role="executor" next={null} />))).toBe("executor");
  });

  it("первый шаг без счётчика и полосы, «Назад» с названием родителя; ссылка «Уже регистрировались? Войти по номеру»", () => {
    const out = html(<RoleStep role="client" next={null} />);
    expect(out).not.toMatch(/Шаг \d из|Анкета|progressbar/);
    expect(count(out, "<h1")).toBe(1);
    expect(text(<RoleStep role="client" next={null} />)).toContain(role.backLabel);
    expect(role.haveAccount).toBe("Уже регистрировались? Войти по номеру");
    expect(text(<RoleStep role="client" next={null} />)).toContain(role.haveAccount);
  });

  it("в доке одна кнопка «Продолжить»; ссылка «Войти по номеру» — вне дока", () => {
    const out = html(<RoleStep role="client" next="/about" />);
    expect(count(out, "data-primary-action")).toBe(1);
    const dock = out.slice(out.indexOf("data-action-dock"));
    expect(dock).toContain(role.submit);
    expect(dock).not.toContain(role.haveAccount);
  });

  it("«Войти по номеру» — действие (забывает прежний выбор роли), а не ссылка: тихая кнопка 48 px, не главная", () => {
    const out = html(<RoleStep role="client" next="/about" />);
    const label = role.haveAccount.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const button = out.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}(?:(?!</button>).)*</button>`))?.[0];
    expect(button).toBeDefined();
    expect(hasClass(button!, "min-h-control")).toBe(true);
    expect(button).not.toContain("data-primary-action");
    expect(out).not.toContain("href=\"/login?step=phone");
  });
});
