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
import { ActivatedRoute } from '@angular/router';
import { PhotoService, Photo, Album } from '../../core/services/photo.service';
import { bindLightboxKeys } from '../../shared/utils/lightbox-keys.util';
import { SUPPORTED_LANGS, Lang } from '../../shared/utils/langs';
import JSZip from 'jszip';

type FilterMode = 'all' | 'favorites' | 'non-favorites';

const TRANSLATIONS: Record<Lang, {
  loading: string;
  notFound: string;
  invalidLink: string;
  photoCount: (n: number) => string;
  favCount: (n: number) => string;
  downloadAll: string;
  downloading: string;
  downloadAllPhotos: string;
  downloadingAll: string;
  noPhotos: string;
  noPhotosFiltered: string;
  favTitle: string;
  favTitleKey: string;
  dlTitle: string;
  modalTitle: string;
  modalBody: string;
  downloadSingle: string;
  downloadFavs: (n: number) => string;
  cancel: string;
  tipBefore: string;
  tipAfter: string;
  keepFavouring: string;
  filterAll: string;
  filterFavs: string;
  filterNonFavs: string;
}> = {
  pt: {
    loading: 'A carregar a galeria…',
    notFound: 'Galeria não encontrada',
    invalidLink: 'Este link pode ser inválido ou o álbum foi apagado.',
    photoCount: (n) => `${n} foto${n !== 1 ? 's' : ''}`,
    favCount: (n) => `❤️ ${n} favorito${n !== 1 ? 's' : ''}`,
    downloadAll: '⬇ Descarregar tudo',
    downloading: '⏳ A descarregar…',
    downloadAllPhotos: '⬇ Descarregar todas as fotos',
    downloadingAll: '⏳ A criar ZIP…',
    noPhotos: 'Ainda não há fotos públicas. Volte mais tarde!',
    favTitle: 'Favorito',
    favTitleKey: 'Favorito (F)',
    dlTitle: 'Descarregar',
    modalTitle: '⬇ Descarregar Foto',
    modalBody: 'Pode descarregar todas as suas fotos favoritas de uma vez — basta continuar a ver as fotos, marcá-las como favoritas e descarregar tudo no final!',
    downloadSingle: 'Descarregar esta foto',
    downloadFavs: (n) => `❤️ Descarregar ${n} favorito${n !== 1 ? 's' : ''}`,
    cancel: 'Cancelar',
    tipBefore: 'Dica: prima',
    tipAfter: 'enquanto vê uma foto para a marcar como favorita.',
    keepFavouring: '🤍 Continuar a marcar favoritos',
    noPhotosFiltered: 'Nenhuma foto nesta categoria.',
    filterAll: 'Todas',
    filterFavs: 'Favoritas',
    filterNonFavs: 'Não favoritas',
  },
  en: {
    loading: 'Loading gallery…',
    notFound: 'Gallery not found',
    invalidLink: 'This link may be invalid or the album was deleted.',
    photoCount: (n) => `${n} photo${n !== 1 ? 's' : ''}`,
    favCount: (n) => `❤️ ${n} favourite${n !== 1 ? 's' : ''}`,
    downloadAll: '⬇ Download all',
    downloading: '⏳ Downloading…',
    downloadAllPhotos: '⬇ Download all photos',
    downloadingAll: '⏳ Creating ZIP…',
    noPhotos: 'No public photos yet. Check back soon!',
    favTitle: 'Favourite',
    favTitleKey: 'Favourite (F)',
    dlTitle: 'Download',
    modalTitle: '⬇ Download Photo',
    modalBody: 'You can download all your favourite photos at once — just keep going through the photos, favourite them, and download everything at the end!',
    downloadSingle: 'Download this photo',
    downloadFavs: (n) => `❤️ Download all ${n} favourite${n !== 1 ? 's' : ''}`,
    cancel: 'Cancel',
    tipBefore: 'Tip: press',
    tipAfter: 'while viewing a photo to favourite it.',
    keepFavouring: '🤍 Keep favouriting photos',
    noPhotosFiltered: 'No photos in this category.',
    filterAll: 'All',
    filterFavs: 'Favourites',
    filterNonFavs: 'Not favourited',
  },
};

@Component({
  selector: 'app-gallery',
  standalone: true,
  imports: [CommonModule, CloudinaryPipe, LightboxImageComponent],
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.scss',
})
export class GalleryComponent implements OnInit, OnDestroy {
  private photoService = inject(PhotoService);
  private route = inject(ActivatedRoute);

  album = signal<Album | null>(null);
  photos = signal<Photo[]>([]);
  loading = signal(true);
  lightboxPhoto = signal<Photo | null>(null);
  lightboxIndex = signal(0);

  favorites = signal<Set<string>>(new Set());
  filterMode = signal<FilterMode>('all');
  downloadPending = signal<Photo | null>(null);
  downloading = signal(false);
  downloadingAll = signal(false);
  lang = signal<Lang>('pt');

  get t() { return TRANSLATIONS[this.lang()]; }

  setLang(l: Lang) { this.lang.set(l); }

  setFilter(mode: FilterMode) { this.filterMode.set(mode); }

  filteredPhotos = computed((): Photo[] => {
    const mode = this.filterMode();
    if (mode === 'favorites') return this.photos().filter(p => this.favorites().has(p.id!));
    if (mode === 'non-favorites') return this.photos().filter(p => !this.favorites().has(p.id!));
    return this.photos();
  });

  // Tiles are rendered in pages as the guest scrolls, instead of all at once.
  private static readonly PAGE = 120;
  renderLimit = signal(GalleryComponent.PAGE);
  visiblePhotos = computed(() => this.filteredPhotos().slice(0, this.renderLimit()));
  private sentinel = viewChild<ElementRef<HTMLElement>>('sentinel');
  private observer?: IntersectionObserver;

  constructor() {
    effect(() => {
      this.filterMode();
      this.renderLimit.set(GalleryComponent.PAGE);
    });
    effect(() => {
      const el = this.sentinel()?.nativeElement;
      this.observer?.disconnect();
      if (!el) return;
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            this.renderLimit.update((n) => n + GalleryComponent.PAGE);
          }
        },
        { rootMargin: '1200px' },
      );
      this.observer.observe(el);
    });
  }

  get albumName(): string {
    const album = this.album();
    if (!album) return '';
    return album.names?.[this.lang()] ?? album.name;
  }

  private storageKey = '';
  private unbindKeys?: () => void;
  private touchStartX = 0;

  onTouchStart(event: TouchEvent) {
    this.touchStartX = event.touches[0].clientX;
  }

  onTouchEnd(event: TouchEvent) {
    const deltaX = event.changedTouches[0].clientX - this.touchStartX;
    if (Math.abs(deltaX) > 50) {
      deltaX < 0 ? this.step(1) : this.step(-1);
      event.stopPropagation();
    }
  }

  ngOnInit() {
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    this.storageKey = `gallery-favorites-${token}`;

    const saved = localStorage.getItem(this.storageKey);
    if (saved) this.favorites.set(new Set(JSON.parse(saved)));

    // Try a custom share link first, fall back to album shareToken
    this.photoService.getShareLinkByToken(token).subscribe((links) => {
      if (links.length > 0) {
        const link = links[0];
        this.photoService.getAlbumById(link.albumId).subscribe((album) => {
          if (!album) { this.loading.set(false); return; }
          this.album.set(album);
          this.photoService.getPublicPhotos(link.albumId).subscribe((photos) => {
            if (link.mode === 'categories' && link.categoryIds.length > 0) {
              this.photos.set(photos.filter(p => p.categories?.some(cId => link.categoryIds.includes(cId))));
            } else {
              this.photos.set(photos);
            }
            this.loading.set(false);
          });
        });
      } else {
        // Backward-compat: album shareToken → all public photos
        this.photoService.getAlbumByToken(token).subscribe((albums) => {
          if (albums.length === 0) { this.loading.set(false); return; }
          const album = albums[0];
          this.album.set(album);
          this.photoService.getPublicPhotos(album.id!).subscribe((photos) => {
            this.photos.set(photos);
            this.loading.set(false);
          });
        });
      }
    });

    this.unbindKeys = bindLightboxKeys({
      isOpen: () => !!this.lightboxPhoto() && !this.downloadPending(),
      prev: () => this.step(-1),
      next: () => this.step(1),
      close: () => this.closeLightbox(),
      onKey: (event): boolean | void => {
        // Modal open: only Escape is allowed, consume everything else
        if (this.downloadPending()) {
          if (event.key === 'Escape') this.downloadPending.set(null);
          return true;
        }
        // F key toggles favourite while lightbox is open
        if (this.lightboxPhoto() && (event.key === 'f' || event.key === 'F')) {
          this.toggleFavorite(this.lightboxPhoto()!);
          return true;
        }
      },
    });
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    this.unbindKeys?.();
    document.body.style.overflow = '';
  }

  // ── Favorites ─────────────────────────────────────────────────────────────

  toggleFavorite(photo: Photo, event?: Event) {
    event?.stopPropagation();
    const favs = new Set(this.favorites());
    favs.has(photo.id!) ? favs.delete(photo.id!) : favs.add(photo.id!);
    this.favorites.set(favs);
    localStorage.setItem(this.storageKey, JSON.stringify([...favs]));
  }

  isFavorite(id: string): boolean {
    return this.favorites().has(id);
  }

  get favoritePhotos(): Photo[] {
    return this.photos().filter((p) => this.favorites().has(p.id!));
  }

  // ── Lightbox ───────────────────────────────────────────────────────────────

  /** Preloads the photos on either side of the lightbox so navigation feels instant. */
  private preloadNeighbours(idx: number) {
    const list = this.filteredPhotos();
    [idx - 1, idx + 1].forEach((i) => {
      const url = list[i]?.url;
      if (url) preloadImage(cloudinaryUrl(url, 'large'));
    });
  }

  openLightbox(photo: Photo) {
    const idx = this.filteredPhotos().findIndex((p) => p.id === photo.id);
    this.lightboxIndex.set(idx);
    this.lightboxPhoto.set(photo);
    this.preloadNeighbours(idx);
    document.body.style.overflow = 'hidden';
  }

  closeLightbox() {
    this.lightboxPhoto.set(null);
    document.body.style.overflow = '';
  }

  prevPhoto(event: Event) { event.stopPropagation(); this.step(-1); }
  nextPhoto(event: Event) { event.stopPropagation(); this.step(1); }

  private step(dir: 1 | -1) {
    const photos = this.filteredPhotos();
    const idx = Math.min(
      Math.max(0, this.lightboxIndex() + dir),
      photos.length - 1
    );
    this.lightboxIndex.set(idx);
    this.lightboxPhoto.set(photos[idx]);
    this.preloadNeighbours(idx);
  }

  // ── Download ──────────────────────────────────────────────────────────────

  requestDownload(photo: Photo, event: Event) {
    event.stopPropagation();
    this.downloadPending.set(photo);
  }

  cancelDownload() { this.downloadPending.set(null); }

  async confirmDownloadSingle() {
    const photo = this.downloadPending()!;
    this.downloadPending.set(null);
    await this.downloadFile(photo.url, photo.name);
  }

  async downloadAllFavorites() {
    this.downloadPending.set(null);
    this.downloading.set(true);
    const favs = this.favoritePhotos;
    for (let i = 0; i < favs.length; i++) {
      await this.downloadFile(favs[i].url, favs[i].name);
      if (i < favs.length - 1) await new Promise((r) => setTimeout(r, 500));
    }
    this.downloading.set(false);
  }

  async downloadAllPhotos() {
    if (this.downloadingAll()) return;
    this.downloadingAll.set(true);
    const photos = this.photos();
    const albumName = this.album()?.name ?? 'photos';
    const zip = new JSZip();
    await Promise.all(
      photos.map(async (photo) => {
        const resp = await fetch(photo.url);
        const blob = await resp.blob();
        zip.file(photo.name || `${photo.id}.jpg`, blob);
      })
    );
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    const objUrl = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `${albumName}.zip`;
    a.click();
    URL.revokeObjectURL(objUrl);
    this.downloadingAll.set(false);
  }

  private async downloadFile(url: string, name: string) {
    const resp = await fetch(url);
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = name || 'photo';
    a.click();
    URL.revokeObjectURL(objUrl);
  }
}
