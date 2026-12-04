/**
 * Cloudinary serves resized/recompressed variants on the fly when a
 * transformation is inserted after `/upload/`. Originals are ~1 MB each;
 * a grid thumbnail is ~15 KB and a screen-sized version ~60 KB.
 * Downloads should keep using the original `photo.url`.
 */
const SIZES = {
  // Square grid tiles (2x for retina at ~220px tiles)
  thumb: 'c_fill,w_440,h_440,q_auto,f_auto',
  // Swipe card / lightbox — fits any screen, keeps aspect ratio
  large: 'c_limit,w_1920,h_1920,q_auto,f_auto',
} as const;

export type CloudinarySize = keyof typeof SIZES;

export function cloudinaryUrl(url: string, size: CloudinarySize): string {
  if (!url?.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
  return url.replace('/upload/', `/upload/${SIZES[size]}/`);
}
