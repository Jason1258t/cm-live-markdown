export interface ImageSettings {
  /** Преобразовать адрес, например идентификатор вложения в blob: или HTTPS. */
  resolve?: (src: string) => string | Promise<string>;
  /** Пока приложение загружает файл, показывать подпись без обращения к сети. */
  pending?: (src: string) => boolean;
}

export interface Phrases {
  imageLoading: string;
  imageNotFound: string;
  tableHint: string;
}

export const defaultPhrases: Phrases = {
  imageLoading: 'Loading image…',
  imageNotFound: 'Image not found',
  tableHint: 'Click to edit the table',
};

export function missingImage(message: string, alt?: string) {
  return alt ? message + ': ' + alt : message;
}

/** Проверяем конечный адрес после преобразования приложением. */
export function imageUrl(url: string) {
  const value = url.trim();
  if (!value || /[\u0000-\u001f]/.test(value)) return '';
  return /^(?:https?:|blob:|data:image\/(?:png|gif|jpe?g|webp|avif);base64,)/i.test(value) || !/^[^/?#]*:/.test(value)
    ? value
    : '';
}

export const TASK = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)]|[a-zа-яё]\))[ \t]+)\[([ xX])\]/i;

/** Строки с единицы. Весь остальной документ, включая CRLF, остаётся без изменений. */
export function toggleTaskLine(source: string, line: number): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  let start = 0;
  for (let n = 1; n < line; n++) {
    const end = source.indexOf('\n', start);
    if (end < 0) return null;
    start = end + 1;
  }
  const task = TASK.exec(source.slice(start));
  if (!task) return null;
  const pos = start + task[1].length + 1;
  return source.slice(0, pos) + (task[2] === ' ' ? 'x' : ' ') + source.slice(pos + 1);
}
