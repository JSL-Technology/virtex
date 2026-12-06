/**
 * The objects a page may show inline through a signed link, and the type each is served as.
 *
 * Only raster images: what an `<img>` draws and nothing executes. SVG is not among them — it is a
 * document that can carry script — and neither is anything a browser renders as a page (HTML, XML,
 * PDF). The type follows the key's extension, which the API wrote when it stored the object, never
 * what the uploader declared.
 */
const DISPLAY_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

/** The image type `storageKey` is served as inline, or `null` when it is served as a download. */
export function displayTypeOf(storageKey: string): string | null {
  const match = /(\.[A-Za-z0-9]{1,10})$/.exec(storageKey);
  return (match && DISPLAY_TYPES[match[1].toLowerCase()]) ?? null;
}
