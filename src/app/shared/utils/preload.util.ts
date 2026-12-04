/** Warms the browser cache so the next lightbox photo shows instantly. */
export function preloadImage(url: string | undefined): void {
  if (url) new Image().src = url;
}
