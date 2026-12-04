import { Component, inject, signal, OnInit, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CloudinaryPipe } from '../../shared/pipes/cloudinary.pipe';
import { Router, RouterModule } from '@angular/router';
import { FormsModule, NgForm } from '@angular/forms';
import { PhotoService, Album, Photo, AlbumCategory } from '../../core/services/photo.service';
import { AuthService } from '../../core/services/auth.service';
import { SUPPORTED_LANGS } from '../../shared/utils/langs';
import { ShareLinkModalComponent } from '../../shared/components/share-link-modal/share-link-modal.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, CloudinaryPipe, RouterModule, FormsModule, ShareLinkModalComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  protected authService = inject(AuthService);
  private photoService = inject(PhotoService);
  private router = inject(Router);

  albums = signal<Album[]>([]);
  covers = signal<Record<string, Photo | null>>({});
  supportedLangs = SUPPORTED_LANGS;
  newAlbumNames: Record<string, string> = Object.fromEntries(
    SUPPORTED_LANGS.map((l) => [l.code, '']),
  );

  searchQuery = '';
  searchLang = SUPPORTED_LANGS[0].code;

  get filteredAlbums(): Album[] {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.albums();
    return this.albums().filter((a) => {
      const name =
        a.names?.[this.searchLang] ?? (this.searchLang === SUPPORTED_LANGS[0].code ? a.name : '');
      return name.toLowerCase().includes(q);
    });
  }
  get primaryNewAlbumName(): string {
    return this.newAlbumNames[SUPPORTED_LANGS[0].code] ?? '';
  }

  // ── Rename state ───────────────────────────────────────────────────────────
  renamingId = signal<string | null>(null);
  renameValues: Record<string, string> = {};

  startRename(album: Album, event: Event) {
    event.stopPropagation();
    this.renamingId.set(album.id!);
    this.renameValues = Object.fromEntries(
      SUPPORTED_LANGS.map((l) => [
        l.code,
        album.names?.[l.code] ?? (l === SUPPORTED_LANGS[0] ? album.name : ''),
      ]),
    );
  }

  confirmRename(album: Album, event: Event) {
    event.stopPropagation();
    const primaryName = this.renameValues[SUPPORTED_LANGS[0].code]?.trim();
    if (primaryName) {
      this.photoService.renameAlbum(album.id!, { ...this.renameValues }).subscribe();
    }
    this.renamingId.set(null);
  }

  cancelRename(event: Event) {
    event.stopPropagation();
    this.renamingId.set(null);
  }

  deleteAlbum(album: Album, event: Event) {
    event.stopPropagation();
    if (!confirm(`Delete album "${album.name}"? This cannot be undone.`)) return;
    this.photoService.deleteAlbum(album.id!).subscribe();
  }

  toggleFaceRecognition(album: Album, event: Event) {
    event.stopPropagation();
    this.photoService
      .toggleAlbumFaceRecognition(album.id!, !album.faceRecognitionDisabled)
      .subscribe();
  }

  ngOnInit() {
    this.photoService.getUserAlbums().subscribe((albums) => {
      this.albums.set(albums);
      albums.forEach((album) => {
        this.photoService.getFirstPhoto(album.id!).subscribe((photo) => {
          this.covers.update((c) => ({ ...c, [album.id!]: photo }));
        });
      });
    });
  }

  createModalOpen = signal(false);

  openCreateModal() {
    this.newAlbumNames = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l.code, '']));
    this.createModalOpen.set(true);
  }

  closeCreateModal() {
    this.createModalOpen.set(false);
  }

  submitCreateAlbum(form: NgForm) {
    if (form.invalid) return;
    this.photoService.createAlbum({ ...this.newAlbumNames }).subscribe(() => {
      this.newAlbumNames = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l.code, '']));
      this.createModalOpen.set(false);
    });
  }

  createAlbum() {
    if (!this.primaryNewAlbumName.trim()) return;
    this.photoService.createAlbum({ ...this.newAlbumNames }).subscribe(() => {
      this.newAlbumNames = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l.code, '']));
    });
  }

  goAlbum(album: Album) {
    this.router.navigate(['/album', album.id]);
  }

  goUpload(album: Album) {
    this.router.navigate(['/upload', album.id]);
  }

  goSwipe(album: Album) {
    this.router.navigate(['/swipe', album.id]);
  }

  // ── Category modal ─────────────────────────────────────────────────────────

  categoryModalAlbum = signal<Album | null>(null);
  categorySlots: { id: string; emoji: string; label: string; hidden: boolean }[] = [];

  openCategoryModal(album: Album, event: Event) {
    event.stopPropagation();
    const cats = album.categories ?? [];
    this.categorySlots = ([1, 2, 3, 4] as const).map((slot) => {
      const cat = cats.find((c) => c.slot === slot);
      return {
        id: cat?.id ?? crypto.randomUUID(),
        emoji: cat?.emoji ?? '',
        label: cat?.label ?? '',
        hidden: cat?.hidden ?? false,
      };
    });
    this.categoryModalAlbum.set(album);
  }

  closeCategoryModal() {
    this.categoryModalAlbum.set(null);
  }

  saveCategories() {
    const album = this.categoryModalAlbum();
    if (!album) return;
    const categories: AlbumCategory[] = this.categorySlots
      .map((s, i) => ({
        id: s.id,
        slot: (i + 1) as 1 | 2 | 3 | 4,
        emoji: s.emoji.trim(),
        label: s.label.trim(),
        hidden: s.hidden,
      }))
      .filter((c) => c.label);
    this.photoService
      .saveAlbumCategories(album.id!, categories)
      .subscribe(() => this.closeCategoryModal());
  }

  // ── Share link modal ───────────────────────────────────────────────────────

  shareLinkModalAlbum = signal<Album | null>(null);

  openShareModal(album: Album, event: Event) {
    event.stopPropagation();
    this.shareLinkModalAlbum.set(album);
  }

  closeShareModal() {
    this.shareLinkModalAlbum.set(null);
  }

  logout() {
    this.authService.logout().subscribe(() => this.router.navigate(['/login']));
  }
}
