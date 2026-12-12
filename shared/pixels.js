// Meta Pixel ids of an offer: every event of its stores is sent to all of them.
export const MAX_PIXELS = 5;

export function pixelIds(tracking) {
  return tracking?.metaPixelIds ?? [];
}
