import type { StorageName } from "./signing";

export type { StorageName } from "./signing";

/**
 * Хранилище файлов. В БД лежат только метаданные (StoredFile), байты — у провайдера:
 *  - local: папка на диске — разработка и сервер с томом; ссылки подписывает HMAC (/api/files/<ключ>);
 *  - s3: любое S3-совместимое хранилище, в том числе облако в РК;
 *  - vercel-blob: стенд на Vercel (приватное хранилище, подписанные ссылки);
 *  - static: только чтение из public/ — файлы сида стенда (ключ — путь внутри public/).
 * Провайдер файла записан в StoredFile.provider: читаем тем, которым записали.
 * Ключи не содержат персональных данных: <purpose>/<yyyy>/<mm>/<id>.<ext>.
 */
export interface StorageProvider {
  readonly name: StorageName;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** null — объекта нет (например, браузер так и не загрузил файл). */
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
  /**
   * Размер объекта без чтения тела (HEAD); null — объекта нет. Нужен, где размер прямой загрузки
   * не ограничен на входе (подписанный PUT в S3 его не ограничивает): проверить до чтения в память.
   */
  size?(key: string): Promise<number | null>;
  /**
   * Запись потока с пределом, не держа файл в памяти. Только local: в s3 и blob браузер пишет сам, мимо нас.
   * Под ключом появляется только целый файл (stored); сбой записи на диск — исключение. Под один ключ — один приём за раз:
   * второй, пока идёт первый, — interrupted.
   */
  putStream?(key: string, body: ReadableStream<Uint8Array>, maxBytes: number): Promise<StreamOutcome>;
  /** Ссылка на скачивание с ограниченным сроком жизни. */
  downloadUrl(key: string, opts: { expiresInSec: number; fileName?: string }): Promise<string>;
  /** Цель для прямой загрузки из браузера, минуя тело запроса к функции (лимит Vercel 4,5 МБ). */
  uploadTarget?(key: string, opts: UploadTargetOpts): Promise<UploadTarget>;
}

/** Чем кончился приём потока: принят, тело пустое, больше предела, связь оборвалась. */
export type StreamOutcome = "stored" | "empty" | "tooLarge" | "interrupted";

export type UploadTargetOpts = {
  contentType: string;
  maxBytes: number;
  expiresInSec: number;
  /** Подписанный токен загрузки: local кладёт его в адрес своего маршрута. */
  token: string;
};

/**
 * Куда браузер отправляет байты:
 *  - http: обычный PUT по подписанному адресу (local, s3) с указанными заголовками;
 *  - vercel-blob: `put` из `@vercel/blob/client` с клиентским токеном.
 */
export type UploadTarget =
  | { kind: "http"; url: string; method: "PUT"; headers: Record<string, string> }
  | { kind: "vercel-blob"; pathname: string; clientToken: string; contentType: string };
