import { previewUrl } from "@/modules/files";

/** Для include заявки: первое фото помещения — обложка карточки в списках. */
export const coverPhoto = {
  where: { purpose: "REQUEST_ROOM" },
  orderBy: { sortOrder: "asc" },
  take: 1,
  select: { id: true, provider: true, storageKey: true, previewKey: true },
} as const;

type CoverFile = { id: string; provider: string; storageKey: string; previewKey: string | null };

/** Обложки списка заявок: функция «заявка → уменьшенная копия первого фото (нет копии — само фото) или null». */
export async function coversOf(rows: readonly { photos: readonly CoverFile[] }[]) {
  const files = rows.flatMap((r) => r.photos.slice(0, 1));
  const covers = await Promise.all(files.map(async (f) => ({ id: f.id, src: await previewUrl(f) })));
  const byId = new Map(covers.map((c) => [c.id, c]));
  return (r: { photos: readonly CoverFile[] }) => (r.photos[0] ? (byId.get(r.photos[0].id) ?? null) : null);
}
