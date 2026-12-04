import { Component, inject, signal, OnInit, computed } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FormsModule, NgForm } from '@angular/forms';
import { CloudinaryPipe } from '../../shared/pipes/cloudinary.pipe';
import { PhotoService, Album, Photo, AlbumCategory } from '../../core/services/photo.service';
import { SUPPORTED_LANGS } from '../../shared/utils/langs';
import { ShareLinkModalComponent } from '../../shared/components/share-link-modal/share-link-modal.component';
import { TopbarComponent } from '../../shared/components/topbar/topbar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { MenuComponent } from '../../shared/components/menu/menu.component';
import { DialogComponent } from '../../shared/components/dialog/dialog.component';

type NameDialog = { mode: 'create' } | { mode: 'rename'; album: Album };

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CloudinaryPipe,
    RouterLink,
    FormsModule,
    ShareLinkModalComponent,
    TopbarComponent,
    IconComponent,
    MenuComponent,
    DialogComponent,
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  private photoService = inject(PhotoService);
  private router = inject(Router);

  albums = signal<Album[]>([]);
  loading = signal(true);
  covers = signal<Record<string, Photo | null>>({});
  supportedLangs = SUPPORTED_LANGS;

  searchQuery = signal('');
  // Matches the album name in any language.
  filteredAlbums = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return this.albums();
    return this.albums().filter((a) =>
      [a.name, ...Object.values(a.names ?? {})].some((n) => n?.toLowerCase().includes(q)),
    );
  });

  ngOnInit() {
    this.photoService.getUserAlbums().subscribe((albums) => {
      this.albums.set(albums);
      this.loading.set(false);
      albums.forEach((album) => {
        if (album.id! in this.covers()) return;
        this.photoService.getFirstPhoto(album.id!).subscribe((photo) => {
          this.covers.update((c) => ({ ...c, [album.id!]: photo }));
        });
      });
    });
  }

  // ── Create / rename (same dialog) ──────────────────────────────────────────
  nameDialog = signal<NameDialog | null>(null);
  names: Record<string, string> = {};

  openCreate() {
    this.names = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l.code, '']));
    this.nameDialog.set({ mode: 'create' });
  }

  openRename(album: Album) {
    this.names = Object.fromEntries(
      SUPPORTED_LANGS.map((l) => [
        l.code,
        album.names?.[l.code] ?? (l === SUPPORTED_LANGS[0] ? album.name : ''),
      ]),
    );
    this.nameDialog.set({ mode: 'rename', album });
  }

  saveNames(form: NgForm, dialog: DialogComponent) {
    const d = this.nameDialog();
    if (!d || form.invalid) {
      form.control.markAllAsTouched();
      return;
    }
    const names = Object.fromEntries(Object.entries(this.names).map(([k, v]) => [k, v.trim()]));
    const done = () => dialog.close();
    if (d.mode === 'create') this.photoService.createAlbum(names).subscribe(done);
    else this.photoService.renameAlbum(d.album.id!, names).subscribe(done);
  }

  deleteAlbum(album: Album) {
    if (!confirm(`Apagar o álbum «${album.name}»? Não é possível desfazer.`)) return;
    this.photoService.deleteAlbum(album.id!).subscribe();
  }

  toggleFaceRecognition(album: Album) {
    this.photoService
      .toggleAlbumFaceRecognition(album.id!, !album.faceRecognitionDisabled)
      .subscribe();
  }

  goSwipe(album: Album) {
    this.router.navigate(['/swipe', album.id]);
  }

  // ── Categories dialog ──────────────────────────────────────────────────────
  categoryAlbum = signal<Album | null>(null);
  categorySlots: { id: string; emoji: string; label: string; hidden: boolean }[] = [];

  openCategories(album: Album) {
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
    this.categoryAlbum.set(album);
  }

  saveCategories(dialog: DialogComponent) {
    const album = this.categoryAlbum();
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
    this.photoService.saveAlbumCategories(album.id!, categories).subscribe(() => dialog.close());
  }

  // ── Share dialog ───────────────────────────────────────────────────────────
  shareAlbum = signal<Album | null>(null);
}
