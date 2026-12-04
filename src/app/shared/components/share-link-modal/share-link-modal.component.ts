import { Component, inject, input, output, signal, effect, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { PhotoService, Album, AlbumCategory, ShareLink } from '../../../core/services/photo.service';

@Component({
  selector: 'app-share-link-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './share-link-modal.component.html',
  styleUrl: './share-link-modal.component.scss',
})
export class ShareLinkModalComponent implements OnDestroy {
  private photoService = inject(PhotoService);

  album = input.required<Album | null>();
  closed = output<void>();

  shareLinks = signal<ShareLink[]>([]);
  shareMode: 'all' | 'categories' = 'all';
  shareLinkCategoryIds = new Set<string>();
  shareLinkLabel = '';
  copiedToken = signal<string | null>(null);

  private sub?: Subscription;

  constructor() {
    effect(() => {
      const album = this.album();
      this.sub?.unsubscribe();
      this.shareLinks.set([]);
      this.shareMode = 'all';
      this.shareLinkCategoryIds = new Set();
      this.shareLinkLabel = '';
      this.copiedToken.set(null);
      if (album) {
        this.sub = this.photoService.getShareLinks(album.id!).subscribe(links => {
          this.shareLinks.set(links);
        });
      }
    });
  }

  ngOnDestroy() {
    this.sub?.unsubscribe();
  }

  close() {
    this.closed.emit();
  }

  get categoriesForAlbum(): AlbumCategory[] {
    return this.album()?.categories ?? [];
  }

  /** Hidden categories are never visible to guests, so they can't be shared. */
  get shareableCategories(): AlbumCategory[] {
    return this.categoriesForAlbum.filter((c) => !c.hidden);
  }

  permanentLinkUrl(): string {
    const album = this.album();
    if (!album) return '';
    return `${window.location.origin}/gallery/${album.shareToken}`;
  }

  shareLinkUrl(token: string): string {
    return `${window.location.origin}/gallery/${token}`;
  }

  copyText(text: string, token: string) {
    navigator.clipboard.writeText(text);
    this.copiedToken.set(token);
    setTimeout(() => this.copiedToken.set(null), 2000);
  }

  toggleShareCategory(catId: string) {
    const set = new Set(this.shareLinkCategoryIds);
    set.has(catId) ? set.delete(catId) : set.add(catId);
    this.shareLinkCategoryIds = set;
  }

  linkDescription(link: ShareLink): string {
    if (link.label) return link.label;
    if (link.mode === 'all') return 'All guest photos';
    const n = link.categoryIds.length;
    return `${n} categor${n === 1 ? 'y' : 'ies'}`;
  }

  linkCategories(link: ShareLink): import('../../../core/services/photo.service').AlbumCategory[] {
    if (link.mode !== 'categories' || !link.categoryIds.length) return [];
    const cats = this.categoriesForAlbum;
    return link.categoryIds.map(id => cats.find(c => c.id === id)).filter(Boolean) as import('../../../core/services/photo.service').AlbumCategory[];
  }

  createAndCopyShareLink() {
    const album = this.album();
    if (!album) return;
    const categoryIds = [...this.shareLinkCategoryIds];
    this.photoService
      .createShareLink(album.id!, this.shareMode, categoryIds, this.shareLinkLabel.trim())
      .subscribe(link => {
        this.copyText(this.shareLinkUrl(link.token!), link.token!);
        this.shareLinkLabel = '';
        this.shareLinkCategoryIds = new Set();
        this.shareMode = 'all';
      });
  }

  confirmDeleteShareLink(link: ShareLink, event: Event) {
    event.stopPropagation();
    if (!confirm('Delete this share link? Anyone with the link will lose access.')) return;
    this.photoService.deleteShareLink(link.id!).subscribe();
  }
}
