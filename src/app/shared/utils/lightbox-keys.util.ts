/**
 * Centralized keyboard handler for lightbox navigation.
 *
 * Binds ←/→ (navigate) and Escape (close) to the window.
 * Returns an unsubscribe function — call it in ngOnDestroy.
 *
 * @param opts.isOpen  - Returns true when the lightbox is active
 * @param opts.prev    - Called on ArrowLeft
 * @param opts.next    - Called on ArrowRight
 * @param opts.close   - Called on Escape
 * @param opts.onKey   - Optional hook called BEFORE built-in handling.
 *                       Return `true` to suppress the built-in handler for that keypress.
 */
export function bindLightboxKeys(opts: {
  isOpen: () => boolean;
  prev: () => void;
  next: () => void;
  close: () => void;
  onKey?: (event: KeyboardEvent) => boolean | void;
}): () => void {
  const handler = (event: KeyboardEvent) => {
    if (opts.onKey?.(event)) return;
    if (!opts.isOpen()) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); opts.prev(); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); opts.next(); }
    else if (event.key === 'Escape') opts.close();
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
