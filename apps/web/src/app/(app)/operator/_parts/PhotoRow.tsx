import { PhotoSlot } from "@/kit";

export type LabelledPhoto = { id: string; src: string; alt: string; /** Уменьшенная копия для миниатюры; нет — сам файл. */ preview?: string };

/** Фото миниатюрами: нажатие открывает оригинал в новой вкладке. Ссылки подписаны и недолговечны. Серверный компонент. */
export function PhotoRow({ photos }: { photos: readonly LabelledPhoto[] }) {
  return (
    <ul className="grid grid-cols-3 gap-2 desktop:grid-cols-4">
      {photos.map((photo) => (
        <li key={photo.id}>
          <a href={photo.src} target="_blank" rel="noopener">
            <PhotoSlot ratio="1/1" src={photo.preview ?? photo.src} alt={photo.alt} sizes="(min-width: 64rem) 160px, 33vw" />
          </a>
        </li>
      ))}
    </ul>
  );
}
