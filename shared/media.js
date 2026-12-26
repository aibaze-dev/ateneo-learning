// Application limits, shared by the file picker and the storage finalizer.
//
// Videos are served from Convex storage and every byte a visitor downloads counts as data egress,
// so their limits are about what each visit costs, not what storage can hold:
// `video` is a VSL (quiz, post-purchase, downsell offer): 40 MB is ~5 min at 720p and 1 Mbps, or
// ~9 min at 600 kbps.
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg'];
const COMPRESS_HINT = 'Comprimilo antes de subirlo (por ejemplo con HandBrake, preset “Fast 720p30”).';

export const MEDIA = {
  image: { types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'], maxBytes: 5 * 1024 * 1024, formats: 'JPG, PNG, WebP, GIF o AVIF', maxMB: 5 },
  video: { types: VIDEO_TYPES, maxBytes: 40 * 1024 * 1024, formats: 'MP4, WebM u OGV', maxMB: 40, sizeHint: COMPRESS_HINT },
  file: { types: ['application/pdf', 'application/epub+zip', 'application/zip', 'application/x-zip-compressed'], maxBytes: 100 * 1024 * 1024, formats: 'PDF, EPUB o ZIP', maxMB: 100 },
};

// How a photo is made lighter before it reaches storage, which serves the file exactly as
// uploaded: the panel does it in the browser (src/panel/media/compress-image.js) and the agent
// that imports products follows the same recipe (shared/product-import.js). Only these types are
// re-encoded: a GIF may be animated, and WebP and AVIF files are already compact.
export const IMAGE_MAX_SIDE = 1600;
export const IMAGE_QUALITY = 0.82;
export const COMPRESSIBLE_IMAGE_TYPES = ['image/jpeg', 'image/png'];

export const isVideoKind = kind => kind === 'video';

const megabytes = bytes => (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');

// Size alone, for files already stored (a video reused from the library).
export function mediaSizeError(kind, size) {
  const rule = MEDIA[kind];
  if (!rule || !Number.isFinite(size) || size <= rule.maxBytes) return '';
  return `Este archivo pesa ${megabytes(size)} MB y el máximo es ${rule.maxMB} MB.${rule.sizeHint ? ` ${rule.sizeHint}` : ''}`;
}

export function mediaError(kind, file) {
  const rule = MEDIA[kind];
  const size = file.size;
  if (!rule || !rule.types.includes(file.contentType ?? file.type ?? '') || !Number.isFinite(size) || size <= 0) {
    return `Elegí un archivo ${rule?.formats ?? 'válido'} de hasta ${rule?.maxMB ?? 0} MB.`;
  }
  return mediaSizeError(kind, size);
}
