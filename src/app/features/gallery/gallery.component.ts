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
import { CloudinaryPipe } from '../../shared/pipes/cloudinary.pipe';
import { LightboxImageComponent } from '../../shared/components/lightbox-image/lightbox-image.component';
import { DialogComponent } from '../../shared/components/dialog/dialog.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { cloudinaryUrl } from '../../shared/utils/cloudinary.util';
import { preloadImage } from '../../shared/utils/preload.util';
import { ActivatedRoute } from '@angular/router';
import { PhotoService, Photo, Album } from '../../core/services/photo.service';
import { bindLightboxKeys } from '../../shared/utils/lightbox-keys.util';
import { SUPPORTED_LANGS, Lang } from '../../shared/utils/langs';
import JSZip from 'jszip';

type FilterMode = 'all' | 'favorites' | 'non-favorites';

const TRANSLATIONS = {
  pt: {
    loading: 'A carregar a galeria…',
    notFound: 'Esta galeria não existe',
    invalidLink: 'O link pode estar incompleto ou o álbum foi apagado. Peça um link novo a quem o enviou.',
    photoCount: (n: number) => (n === 1 ? '1 foto' : `${n} fotos`),
    favNote: 'As favoritas ficam guardadas neste dispositivo.',
    downloadAllPhotos: 'Descarregar todas',
    downloadFavs: (n: number) => (n === 1 ? 'Descarregar 1 favorita' : `Descarregar ${n} favoritas`),
    noPhotos: 'Ainda não há fotos aqui. Volte mais tarde.',
    noFavs: 'Ainda não marcou nenhuma favorita. Toque no coração de uma foto para a guardar aqui.',
    noNonFavs: 'Todas as fotos estão nas favoritas.',
    favAdd: 'Marcar como favorita',
    favRemove: 'Tirar das favoritas',
    favorite: 'Favorita',
    open: 'Abrir foto',
    dlTitle: 'Descarregar esta foto',
    modalTitle: 'Descarregar foto',
    modalBody: 'Quer várias fotos? Marque-as com o coração e descarregue as favoritas todas de uma vez.',
    downloadSingle: 'Descarregar esta foto',
    keepBrowsing: 'Continuar a ver',
    tipBefore: 'Dica: carregue em',
    tipAfter: 'para marcar a foto como favorita.',
    filterAll: 'Todas',
    filterFavs: 'Favoritas',
    filterNonFavs: 'Por marcar',
    show: 'Mostrar',
    language: 'Idioma',
    close: 'Fechar',
    prev: 'Foto anterior',
    next: 'Foto seguinte',
  },
  en: {
    loading: 'Loading the gallery…',
    notFound: 'This gallery does not exist',
    invalidLink: 'The link may be incomplete or the album was deleted. Ask whoever sent it for a new link.',
    photoCount: (n: number) => (n === 1 ? '1 photo' : `${n} photos`),
    favNote: 'Favourites are saved on this device.',
    downloadAllPhotos: 'Download all',
    downloadFavs: (n: number) => (n === 1 ? 'Download 1 favourite' : `Download ${n} favourites`),
    noPhotos: 'There are no photos here yet. Check back later.',
    noFavs: 'No favourites yet. Tap the heart on a photo to keep it here.',
    noNonFavs: 'Every photo is in your favourites.',
    favAdd: 'Add to favourites',
    favRemove: 'Remove from favourites',
    favorite: 'Favourite',
    open: 'Open photo',
    dlTitle: 'Download this photo',
    modalTitle: 'Download photo',
    modalBody: 'Want several photos? Mark them with the heart and download all your favourites at once.',
    downloadSingle: 'Download this photo',
    keepBrowsing: 'Keep browsing',
    tipBefore: 'Tip: press',
    tipAfter: 'to mark the photo as a favourite.',
    filterAll: 'All',
    filterFavs: 'Favourites',
    filterNonFavs: 'Not marked',
    show: 'Show',
    language: 'Language',
    close: 'Close',
    prev: 'Previous photo',
    next: 'Next photo',
  },
} satisfies Record<Lang, Record<string, unknown>>;

@Component({
  selector: 'app-gallery',
  standalone: true,
  imports: [CloudinaryPipe, LightboxImageComponent, DialogComponent, IconComponent],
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
  langs = SUPPORTED_LANGS;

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

  nonFavoriteCount(): number {
    return this.photos().length - this.favoritePhotos.length;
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
    try {
      const favs = this.favoritePhotos;
      for (let i = 0; i < favs.length; i++) {
        await this.downloadFile(favs[i].url, favs[i].name);
        if (i < favs.length - 1) await new Promise((r) => setTimeout(r, 500));
      }
    } finally {
      this.downloading.set(false);
    }
  }

  async downloadAllPhotos() {
    if (this.downloadingAll()) return;
    this.downloadingAll.set(true);
    try {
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
    } finally {
      this.downloadingAll.set(false);
    }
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
