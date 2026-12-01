/**
 * Название и цвета продукта — в одном месте: товарный знак в проверке (ТЗ п. 3), имя может смениться.
 * Тексты и PDF берут имя отсюда, значки приложения — цвета (scripts/generate-icons.mjs); brand.test.ts не пускает имя в код
 * мимо этого файла.
 */
export const brand = {
  name: "Сенім",
  tagline: "Мебель на заказ — деньги в банке под защитой",
  /** Поддержка. Временный адрес по решению владельца; заменится адресом на домене продукта. */
  support: { email: "sunrisefeex@gmail.com" },
  colors: {
    primary: "#007d50",
    canvas: "#f3f5f7",
    surface: "#ffffff",
    ink: "#151a22",
    muted: "#566070",
    line: "#e4e8e6",
    onPrimary: "#ffffff",
  },
} as const;
