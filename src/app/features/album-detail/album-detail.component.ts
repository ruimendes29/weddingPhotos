import {
  Component,
  inject,
  signal,
  computed,
  effect,
  OnInit,
  OnDestroy,
  ElementRef,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { CloudinaryPipe } from '../../shared/pipes/cloudinary.pipe';
import { LightboxImageComponent } from '../../shared/components/lightbox-image/lightbox-image.component';
import { cloudinaryUrl } from '../../shared/utils/cloudinary.util';
import { preloadImage } from '../../shared/utils/preload.util';
import { ActivatedRoute, Router } from '@angular/router';
import { PhotoService, Photo, Album, AlbumCategory } from '../../core/services/photo.service';
import { PersonService, Person } from '../../core/services/person.service';
import { bindLightboxKeys } from '../../shared/utils/lightbox-keys.util';
import { ShareLinkModalComponent } from '../../shared/components/share-link-modal/share-link-modal.component';

type Filter = 'all' | 'categorized' | 'uncategorized';

@Component({
  selector: 'app-album-detail',
  standalone: true,
  imports: [CommonModule, CloudinaryPipe, LightboxImageComponent, ShareLinkModalComponent],
  templateUrl: './album-detail.component.html',
  styleUrl: './album-detail.component.scss',
})
export class AlbumDetailComponent implements OnInit, OnDestroy {
  private unbindKeys?: () => void;
  private photoService = inject(PhotoService);
  private personService = inject(PersonService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  album = signal<Album | null>(null);
  photos = signal<Photo[]>([]);
  persons = signal<Person[]>([]);
  filter = signal<Filter>('all');
  loading = signal(true);
  lightboxPhoto = signal<Photo | null>(null);
  lightboxIndex = signal(0);

  // ── Multi-select ──────────────────────────────────────────────────────────
  selectMode = signal(false);
  selected = signal<Set<string>>(new Set());
  savingBulk = signal(false);
  private lastSelectedId: string | null = null;

  // ── Category filter ───────────────────────────────────────────────────────
  categoryFilter = signal<Set<string>>(new Set());
  categoryFilterMode = signal<'include' | 'exclude'>('include');
  categoryFilterOperator = signal<'any' | 'all'>('any');
  categoryDropdownOpen = signal(false);

  // ── Person filter ─────────────────────────────────────────────────────────
  personFilter = signal<Set<string>>(new Set());
  personDropdownOpen = signal(false);

  togglePersonFilter(personId: string) {
    const s = new Set(this.personFilter());
    s.has(personId) ? s.delete(personId) : s.add(personId);
    this.personFilter.set(s);
  }

  clearPersonFilter() {
    this.personFilter.set(new Set());
  }

  togglePersonDropdown() {
    this.personDropdownOpen.update((v) => !v);
  }

  get albumCategories(): AlbumCategory[] {
    return this.album()?.categories ?? [];
  }

  // ── Incremental rendering ─────────────────────────────────────────────────
  // Rendering ~2000 tiles at once makes the page sluggish, so tiles are added
  // in pages as the user scrolls towards the sentinel below the grid.
  private static readonly PAGE = 120;
  renderLimit = signal(AlbumDetailComponent.PAGE);
  visible = computed(() => this.filtered().slice(0, this.renderLimit()));
  private sentinel = viewChild<ElementRef<HTMLElement>>('sentinel');
  private observer?: IntersectionObserver;

  constructor() {
    // Back to the first page whenever the filters change.
    effect(() => {
      this.filter();
      this.categoryFilter();
      this.categoryFilterMode();
      this.categoryFilterOperator();
      this.personFilter();
      this.renderLimit.set(AlbumDetailComponent.PAGE);
    });
    effect(() => {
      const el = this.sentinel()?.nativeElement;
      this.observer?.disconnect();
      if (!el) return;
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            this.renderLimit.update((n) => n + AlbumDetailComponent.PAGE);
          }
        },
        { rootMargin: '1200px' },
      );
      this.observer.observe(el);
    });
  }

  /** Category objects per photo id, so tiles don't re-filter on every change detection. */
  private categoriesByPhoto = computed(() => {
    const cats = this.album()?.categories ?? [];
    const map = new Map<string, AlbumCategory[]>();
    for (const p of this.photos()) {
      if (p.categories?.length) map.set(p.id!, cats.filter((c) => p.categories!.includes(c.id)));
    }
    return map;
  });

  lightboxPhotoCategories(): AlbumCategory[] {
    const cats = this.lightboxPhoto()?.categories ?? [];
    return this.albumCategories.filter((c) => cats.includes(c.id));
  }

  toggleCategoryFilter(catId: string) {
    const s = new Set(this.categoryFilter());
    s.has(catId) ? s.delete(catId) : s.add(catId);
    this.categoryFilter.set(s);
  }

  toggleCategoryFilterMode() {
    this.categoryFilterMode.update((m) => (m === 'include' ? 'exclude' : 'include'));
  }

  toggleCategoryFilterOperator() {
    this.categoryFilterOperator.update((op) => (op === 'any' ? 'all' : 'any'));
  }

  toggleCategoryDropdown() {
    this.categoryDropdownOpen.update((v) => !v);
  }

  clearCategoryFilter() {
    this.categoryFilter.set(new Set());
  }

  categorizedCount = computed(() => this.photos().filter((p) => p.categories?.length).length);

  filtered = computed((): Photo[] => {
    const f = this.filter();
    let photos = this.photos().filter((p) =>
      f === 'all' ? true : f === 'categorized' ? !!p.categories?.length : !p.categories?.length,
    );
    const catFilter = this.categoryFilter();
    if (catFilter.size > 0) {
      const mode = this.categoryFilterMode();
      const op = this.categoryFilterOperator();
      const matchFn =
        op === 'all'
          ? (p: Photo) => [...catFilter].every((cId) => p.categories?.includes(cId))
          : (p: Photo) => p.categories?.some((cId) => catFilter.has(cId)) ?? false;
      if (mode === 'include') {
        photos = photos.filter(matchFn);
      } else {
        photos = photos.filter((p) => !matchFn(p));
      }
    }
    const personFilter = this.personFilter();
    if (personFilter.size > 0) {
      photos = photos.filter((p) => p.faces?.some((f) => personFilter.has(f.personId)) ?? false);
    }
    return photos;
  });

  ngOnInit() {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.photoService.getUserAlbums().subscribe((albums) => {
      this.album.set(albums.find((a) => a.id === albumId) ?? null);
    });
    this.photoService.getAlbumPhotos(albumId).subscribe((photos) => {
      this.photos.set([...photos].sort((a, b) => a.name.localeCompare(b.name)));
      this.loading.set(false);
    });
    this.personService.getPersonsByAlbum(albumId).subscribe((persons) => {
      this.persons.set(persons);
    });
    window.addEventListener('mousemove', this.onWindowMouseMove);
    window.addEventListener('mouseup', this.onWindowMouseUp);
    window.addEventListener('touchmove', this.onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', this.onWindowTouchEnd);
    window.addEventListener('touchcancel', this.onWindowTouchEnd);
    this.unbindKeys = bindLightboxKeys({
      isOpen: () => !!this.lightboxPhoto(),
      prev: () => this.step(-1),
      next: () => this.step(1),
      close: () => this.closeLightbox(),
    });
  }

  ngOnDestroy() {
    this.endDrag();
    window.removeEventListener('mousemove', this.onWindowMouseMove);
    window.removeEventListener('mouseup', this.onWindowMouseUp);
    window.removeEventListener('touchmove', this.onWindowTouchMove);
    window.removeEventListener('touchend', this.onWindowTouchEnd);
    window.removeEventListener('touchcancel', this.onWindowTouchEnd);
    this.observer?.disconnect();
    this.unbindKeys?.();
  }

  setFilter(f: Filter) {
    this.filter.set(f);
  }

  photoCategories(photo: Photo): AlbumCategory[] {
    return this.categoriesByPhoto().get(photo.id!) ?? [];
  }

  onTileClick(photo: Photo, event: MouseEvent) {
    if (this.suppressClick) {
      // The press already selected/unselected via drag selection.
      this.suppressClick = false;
      return;
    }
    if (this.selectMode()) {
      this.toggleSelected(photo, event.shiftKey);
    } else {
      this.openLightbox(photo);
    }
  }

  // ── Multi-select ──────────────────────────────────────────────────────────

  toggleSelectMode() {
    this.selectMode.update((v) => !v);
    this.clearSelection();
  }

  /** Shift-click selects the whole range since the last clicked photo. */
  toggleSelected(photo: Photo, range = false) {
    const s = new Set(this.selected());
    const list = this.filtered();
    const from = list.findIndex((p) => p.id === this.lastSelectedId);
    const to = list.findIndex((p) => p.id === photo.id);
    if (range && from !== -1 && to !== -1) {
      const [a, b] = from < to ? [from, to] : [to, from];
      list.slice(a, b + 1).forEach((p) => s.add(p.id!));
    } else {
      s.has(photo.id!) ? s.delete(photo.id!) : s.add(photo.id!);
    }
    this.lastSelectedId = photo.id!;
    this.selected.set(s);
  }

  // ── Drag selection ────────────────────────────────────────────────────────
  // Press on a photo and drag across others: if the first photo was unselected
  // the sweep selects, otherwise it unselects. Like Google Photos, the sweep
  // covers the whole range in grid order, and dragging back restores the
  // photos you leave. Mouse: drag directly (in select mode). Touch: long-press
  // (which also enters select mode) then drag, so normal swipes still scroll.

  dragging = signal(false);
  private drag: {
    ids: string[];
    startIdx: number;
    currentIdx: number;
    add: boolean;
    base: Set<string>;
    x: number;
    y: number;
  } | null = null;
  private suppressClick = false;
  private touchStart: { x: number; y: number; photo: Photo } | null = null;
  private longPressTimer?: ReturnType<typeof setTimeout>;
  private lastTouchAt = 0;
  private autoScrollRaf = 0;
  private static readonly LONG_PRESS_MS = 350;

  onTileMouseDown(photo: Photo, event: MouseEvent) {
    // Browsers fire emulated mouse events after a touch — ignore those.
    if (Date.now() - this.lastTouchAt < 800) return;
    this.suppressClick = false;
    if (!this.selectMode() || event.button !== 0 || event.shiftKey) return;
    event.preventDefault(); // no text selection or native image drag
    this.startDrag(photo, event.clientX, event.clientY);
  }

  onTileTouchStart(photo: Photo, event: TouchEvent) {
    this.lastTouchAt = Date.now();
    this.suppressClick = false;
    clearTimeout(this.longPressTimer);
    if (event.touches.length !== 1) {
      this.touchStart = null;
      return;
    }
    const t = event.touches[0];
    this.touchStart = { x: t.clientX, y: t.clientY, photo };
    this.longPressTimer = setTimeout(() => {
      const start = this.touchStart;
      if (!start) return;
      if (!this.selectMode()) {
        this.selectMode.set(true);
        this.clearSelection();
      }
      navigator.vibrate?.(15);
      this.startDrag(start.photo, start.x, start.y);
    }, AlbumDetailComponent.LONG_PRESS_MS);
  }

  /** Stops the long-press context menu / image callout on phones. */
  onTileContextMenu(event: Event) {
    if (this.touchStart || this.drag) event.preventDefault();
  }

  private startDrag(photo: Photo, x: number, y: number) {
    const ids = this.filtered().map((p) => p.id!);
    const idx = ids.indexOf(photo.id!);
    if (idx === -1) return;
    const base = new Set(this.selected());
    this.drag = { ids, startIdx: idx, currentIdx: idx, add: !base.has(photo.id!), base, x, y };
    this.dragging.set(true);
    this.suppressClick = true;
    this.lastSelectedId = photo.id!;
    this.applyDragRange();
    this.autoScrollRaf = requestAnimationFrame(this.autoScroll);
  }

  private applyDragRange() {
    const d = this.drag!;
    const sel = new Set(d.base);
    const [a, b] = d.startIdx < d.currentIdx ? [d.startIdx, d.currentIdx] : [d.currentIdx, d.startIdx];
    for (let i = a; i <= b; i++) {
      d.add ? sel.add(d.ids[i]) : sel.delete(d.ids[i]);
    }
    this.selected.set(sel);
  }

  private moveDrag(x: number, y: number) {
    const d = this.drag;
    if (!d) return;
    d.x = x;
    d.y = y;
    const tile = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-photo-id]');
    const idx = tile ? d.ids.indexOf(tile.dataset['photoId']!) : -1;
    if (idx !== -1 && idx !== d.currentIdx) {
      d.currentIdx = idx;
      this.applyDragRange();
    }
  }

  private endDrag() {
    clearTimeout(this.longPressTimer);
    this.touchStart = null;
    if (!this.drag) return;
    this.drag = null;
    this.dragging.set(false);
    cancelAnimationFrame(this.autoScrollRaf);
  }

  /** Scrolls the page while the pointer is held near the top/bottom edge. */
  private autoScroll = () => {
    const d = this.drag;
    if (!d) return;
    const edge = 80;
    const maxSpeed = 18;
    let speed = 0;
    if (d.y < edge) speed = -maxSpeed * ((edge - d.y) / edge);
    else if (d.y > window.innerHeight - edge)
      speed = maxSpeed * ((d.y - (window.innerHeight - edge)) / edge);
    if (speed) {
      window.scrollBy(0, speed);
      this.moveDrag(d.x, d.y);
    }
    this.autoScrollRaf = requestAnimationFrame(this.autoScroll);
  };

  private onWindowMouseMove = (e: MouseEvent) => {
    if (!this.drag) return;
    // Button released outside the window — no mouseup was delivered.
    if (e.buttons === 0) return this.endDrag();
    this.moveDrag(e.clientX, e.clientY);
  };
  private onWindowMouseUp = () => this.endDrag();
  private onWindowTouchMove = (e: TouchEvent) => {
    const t = e.touches[0];
    if (this.drag) {
      e.preventDefault(); // keep the page still while sweeping
      this.moveDrag(t.clientX, t.clientY);
    } else if (this.touchStart) {
      // Finger moved before the long-press fired → it's a scroll, not a selection.
      if (Math.hypot(t.clientX - this.touchStart.x, t.clientY - this.touchStart.y) > 10) {
        clearTimeout(this.longPressTimer);
        this.touchStart = null;
      }
    }
  };
  private onWindowTouchEnd = () => this.endDrag();

  selectAllFiltered() {
    this.selected.set(new Set(this.filtered().map((p) => p.id!)));
  }

  clearSelection() {
    this.selected.set(new Set());
    this.lastSelectedId = null;
  }

  /** Category ids that every selected photo already has. */
  private selectionCategories = computed(() => {
    const sel = this.selected();
    const photos = this.photos().filter((p) => sel.has(p.id!));
    return new Set(
      this.albumCategories
        .map((c) => c.id)
        .filter((id) => photos.length > 0 && photos.every((p) => p.categories?.includes(id))),
    );
  });

  /** True when every selected photo already has the category. */
  selectionHasCategory(catId: string): boolean {
    return this.selectionCategories().has(catId);
  }

  /** Adds the category to all selected photos, or removes it if they all have it already. */
  applyCategoryToSelection(catId: string) {
    const sel = this.selected();
    if (sel.size === 0 || this.savingBulk()) return;
    const remove = this.selectionHasCategory(catId);
    const updates = new Map<string, string[]>();
    this.photos()
      .filter((p) => sel.has(p.id!))
      .forEach((p) => {
        const cats = new Set(p.categories ?? []);
        if (remove === cats.has(catId)) {
          remove ? cats.delete(catId) : cats.add(catId);
          updates.set(p.id!, [...cats]);
        }
      });
    this.savingBulk.set(true);
    this.photoService.setManyPhotoCategories(updates, this.albumCategories).subscribe({
      next: () => this.savingBulk.set(false),
      error: (err) => {
        console.error('[bulk categories] failed:', err);
        alert('Could not save categories — please try again.');
        this.savingBulk.set(false);
      },
    });
  }

  /** Removes every category from the selected photos. */
  clearCategoriesOfSelection() {
    const sel = this.selected();
    if (sel.size === 0 || this.savingBulk()) return;
    const updates = new Map<string, string[]>();
    this.photos()
      .filter((p) => sel.has(p.id!) && p.categories?.length)
      .forEach((p) => updates.set(p.id!, []));
    this.savingBulk.set(true);
    this.photoService.setManyPhotoCategories(updates, this.albumCategories).subscribe({
      next: () => this.savingBulk.set(false),
      error: (err) => {
        console.error('[bulk categories] failed:', err);
        alert('Could not save categories — please try again.');
        this.savingBulk.set(false);
      },
    });
  }

  /** Preloads the photos on either side of the lightbox so navigation feels instant. */
  private preloadNeighbours(idx: number) {
    const list = this.filtered();
    [idx - 1, idx + 1].forEach((i) => {
      const url = list[i]?.url;
      if (url) preloadImage(cloudinaryUrl(url, 'large'));
    });
  }

  openLightbox(photo: Photo) {
    const idx = this.filtered().findIndex((p) => p.id === photo.id);
    this.lightboxIndex.set(idx);
    this.lightboxPhoto.set(photo);
    this.preloadNeighbours(idx);
  }

  closeLightbox() {
    this.lightboxPhoto.set(null);
  }

  prevPhoto(event: Event) {
    event.stopPropagation();
    this.step(-1);
  }
  nextPhoto(event: Event) {
    event.stopPropagation();
    this.step(1);
  }

  private step(dir: 1 | -1) {
    const idx = Math.min(Math.max(0, this.lightboxIndex() + dir), this.filtered().length - 1);
    this.lightboxIndex.set(idx);
    this.lightboxPhoto.set(this.filtered()[idx]);
    this.preloadNeighbours(idx);
  }

  back() {
    this.router.navigate(['/dashboard']);
  }

  goUpload() {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.router.navigate(['/upload', albumId]);
  }

  goSwipe() {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.router.navigate(['/swipe', albumId]);
  }

  goSwipeUncategorized() {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.router.navigate(['/swipe', albumId], { queryParams: { uncategorized: 1 } });
  }

  goSwipeFromPhoto(photo: Photo) {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.router.navigate(['/swipe', albumId], { queryParams: { startAt: photo.id } });
  }

  goPeople() {
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.router.navigate(['/people', albumId]);
  }

  // ── Share link modal ───────────────────────────────────────────────────────

  shareLinkModalAlbum = signal<Album | null>(null);
  clearingFaces = signal(false);

  openShareModal() {
    this.shareLinkModalAlbum.set(this.album());
  }

  closeShareModal() {
    this.shareLinkModalAlbum.set(null);
  }

  clearAllFaces() {
    if (!confirm('Remove all face tags from every photo in this album? This cannot be undone.'))
      return;
    const albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.clearingFaces.set(true);
    this.photoService.clearAllPhotoFaces(albumId).subscribe({
      next: () => this.clearingFaces.set(false),
      error: () => this.clearingFaces.set(false),
    });
  }
}
