/**
 * @code-lab/core — Shared Raster Image Allowlist
 * ============================================================================
 * Single source of truth for supported raster image extensions and MIME types
 * shared across local folder mounting, file uploads, ZIP extraction, and the
 * workbench image preview surfaces.
 *
 * Pure headless core module: zero browser DOM globals.
 */

export const RASTER_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon'
});

export const RASTER_IMAGE_EXTENSIONS: readonly string[] = Object.freeze(
  Object.keys(RASTER_IMAGE_MIME_BY_EXT)
);

/**
 * Returns the MIME type for an allowlisted raster image filename, or `null`
 * if the file extension is not in the raster allowlist.
 */
export function getRasterImageMimeType(filename: string): string | null {
  if (!filename) return null;
  const match = String(filename).match(/\.([a-z0-9]+)$/i);
  if (!match) return null;
  const ext = match[1].toLowerCase();
  return Object.prototype.hasOwnProperty.call(RASTER_IMAGE_MIME_BY_EXT, ext)
    ? RASTER_IMAGE_MIME_BY_EXT[ext]
    : null;
}

/**
 * Returns `true` when `filename` has an allowlisted raster image extension
 * (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.ico`).
 */
export function isAllowlistedRasterImage(filename: string): boolean {
  return getRasterImageMimeType(filename) !== null;
}
