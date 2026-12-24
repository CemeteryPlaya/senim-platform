import { beforeEach, describe, expect, it, vi } from "vitest";
import { ru } from "@/i18n/ru";
import { firstReadyPhoto, latestReportPhoto } from "@/modules/deal-core";
import type { CurrentUser } from "@/modules/identity";
import { cardCover, coverOf, dealCover, mayHaveReports } from "./deal-cover";

vi.mock("@/modules/deal-core", () => ({ firstReadyPhoto: vi.fn(), latestReportPhoto: vi.fn() }));

const report = (id: string, createdAt: string, photos: string[]) => ({
  id,
  title: `Отчёт ${id}`,
  text: "",
  createdAt: new Date(createdAt),
  photos: photos.map((src, index) => ({ id: `${id}-${index}`, src })),
});

describe("обложка героя сделки", () => {
  it("читаем сделку только в статусах, где бывают отчёты хода работ", () => {
    for (const status of ["IN_PROGRESS", "READY", "ACCEPTED", "SPLIT_PAYOUT"] as const) expect(mayHaveReports(status)).toBe(true);
    for (const status of ["CREATED", "PAID_HOLD", "CANCELLED", "REFUNDED"] as const) expect(mayHaveReports(status)).toBe(false);
  });

  it("самый свежий отчёт с фото — его первое фото; отчётов с фото нет — без обложки", () => {
    const reports = [report("a", "2026-11-01T10:00:00Z", ["/a.webp"]), report("b", "2026-11-05T10:00:00Z", ["/b1.webp", "/b2.webp"]), report("c", "2026-11-07T10:00:00Z", [])];
    expect(coverOf(reports)).toMatchObject({ src: "/b1.webp" });
    expect(coverOf([report("c", "2026-11-07T10:00:00Z", [])])).toBeNull();
    expect(coverOf([])).toBeNull();
  });

  it("работа сдана — первое фото сдачи до конца сделки; фото сдачи нет или работа ещё идёт — фото отчёта", () => {
    const progressReports = [report("a", "2026-11-01T10:00:00Z", ["/workshop.webp"])];
    const ready = { photos: [{ src: "/ready-1.webp" }, { src: "/ready-2.webp" }] };
    for (const status of ["READY", "ACCEPTED", "SPLIT_PAYOUT"] as const) {
      expect(cardCover({ status, ready, progressReports })).toEqual({ src: "/ready-1.webp", alt: "Фото сдачи 1" });
      expect(cardCover({ status, ready: { photos: [] }, progressReports })).toMatchObject({ src: "/workshop.webp" });
    }
    expect(cardCover({ status: "IN_PROGRESS", ready: null, progressReports })).toMatchObject({ src: "/workshop.webp" });
    expect(cardCover({ status: "REFUNDED", ready, progressReports })).toMatchObject({ src: "/workshop.webp" });
  });
});

describe("dealCover: обложка на главной — по тому же правилу", () => {
  const user = { id: "u1" } as CurrentUser;
  beforeEach(() => {
    vi.mocked(firstReadyPhoto).mockReset().mockResolvedValue({ id: "p1", src: "/ready.webp" });
    vi.mocked(latestReportPhoto).mockReset().mockResolvedValue({ id: "p2", src: "/workshop.webp", reportTitle: "Корпус" });
  });

  it("сдана — фото сдачи; фото сдачи нет — отчёт; идёт работа — фото сдачи не читаем", async () => {
    expect(await dealCover(user, { id: "d1", status: "ACCEPTED" })).toEqual({ src: "/ready.webp", alt: ru.app.deal.card.delivery.photoAlt(1) });
    vi.mocked(firstReadyPhoto).mockClear().mockResolvedValue(null);
    expect(await dealCover(user, { id: "d1", status: "READY" })).toEqual({ src: "/workshop.webp", alt: ru.app.deal.card.reports.photoAlt("Корпус", 1) });
    vi.mocked(firstReadyPhoto).mockClear();
    expect(await dealCover(user, { id: "d1", status: "IN_PROGRESS" })).toMatchObject({ src: "/workshop.webp" });
    expect(firstReadyPhoto).not.toHaveBeenCalled();
  });
});
