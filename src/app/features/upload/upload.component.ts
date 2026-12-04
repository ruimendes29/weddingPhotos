import { Component, inject, signal, OnInit, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { take } from 'rxjs/operators';
import { firstValueFrom } from 'rxjs';
import JSZip from 'jszip';
import { PhotoService, Photo, Album } from '../../core/services/photo.service';
import { PersonService } from '../../core/services/person.service';
import { FaceRecognitionService } from '../../core/services/face-recognition.service';
import { TopbarComponent } from '../../shared/components/topbar/topbar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';

interface UploadItem {
  file: File;
  preview: string;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
}

@Component({
  selector: 'app-upload',
  standalone: true,
  imports: [RouterLink, TopbarComponent, IconComponent],
  templateUrl: './upload.component.html',
  styleUrl: './upload.component.scss',
})
export class UploadComponent implements OnInit {
  private photoService = inject(PhotoService);
  private personService = inject(PersonService);
  private faceService = inject(FaceRecognitionService);
  private route = inject(ActivatedRoute);

  albumId = '';
  private album: Album | null = null;
  items = signal<UploadItem[]>([]);
  uploading = signal(false);
  isDragging = signal(false);
  /** Files ignored because a photo with the same name is already in the album or queue. */
  skippedDuplicates = signal<string[]>([]);
  private existingNames = new Set<string>();
  private destroyRef = inject(DestroyRef);

  ngOnInit() {
    this.albumId = this.route.snapshot.paramMap.get('albumId') ?? '';
    this.destroyRef.onDestroy(() => this.items().forEach((i) => URL.revokeObjectURL(i.preview)));
    this.photoService
      .getAlbumById(this.albumId)
      .pipe(take(1))
      .subscribe((a) => {
        this.album = a;
      });
    // Photo names are the album's identity: the same name is never uploaded twice.
    this.photoService
      .getAlbumPhotos(this.albumId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((photos) => {
        this.existingNames = new Set(photos.map((p) => this.nameKey(p.name)));
      });
  }

  private nameKey(name: string): string {
    return name.trim().toLowerCase();
  }

  onFileSelect(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files) this.processFiles(Array.from(input.files));
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    this.isDragging.set(true);
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.isDragging.set(false);
    this.processFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  private async processFiles(files: File[]) {
    const imageFiles: File[] = [];
    for (const file of files) {
      if (file.type === 'application/zip' || file.name.toLowerCase().endsWith('.zip')) {
        const extracted = await this.extractFromZip(file);
        imageFiles.push(...extracted);
      } else if (file.type.startsWith('image/')) {
        imageFiles.push(file);
      }
    }
    this.addFiles(imageFiles);
  }

  private async extractFromZip(zipFile: File): Promise<File[]> {
    const zip = await JSZip.loadAsync(zipFile);
    const imageFiles: File[] = [];
    const promises: Promise<void>[] = [];

    zip.forEach((relativePath, zipEntry) => {
      if (zipEntry.dir) return;
      if (!/\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(relativePath)) return;
      const fileName = relativePath.split('/').pop() || relativePath;
      const promise = zipEntry.async('blob').then((blob) => {
        const mimeType = this.getMimeType(fileName);
        imageFiles.push(new File([blob], fileName, { type: mimeType }));
      });
      promises.push(promise);
    });

    await Promise.all(promises);
    return imageFiles;
  }

  private getMimeType(fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
    const map: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      bmp: 'image/bmp',
      tif: 'image/tiff',
      tiff: 'image/tiff',
    };
    return map[ext] ?? 'image/jpeg';
  }

  private addFiles(files: File[]) {
    const queued = new Set(this.items().map((i) => this.nameKey(i.file.name)));
    const skipped: string[] = [];
    const unique = files.filter((f) => {
      const key = this.nameKey(f.name);
      if (this.existingNames.has(key) || queued.has(key)) {
        skipped.push(f.name);
        return false;
      }
      queued.add(key);
      return true;
    });
    this.skippedDuplicates.update((prev) => [...prev, ...skipped]);
    const newItems: UploadItem[] = unique.map((f) => ({
      file: f,
      preview: URL.createObjectURL(f),
      progress: 0,
      status: 'pending',
    }));
    this.items.update((prev) => [...prev, ...newItems]);
  }

  private readonly CONCURRENT_UPLOADS = 5;

  uploadAll() {
    // Re-check against the album in case its photo list arrived after files were added.
    const late = this.items().filter(
      (i) => i.status === 'pending' && this.existingNames.has(this.nameKey(i.file.name)),
    );
    if (late.length) {
      this.skippedDuplicates.update((prev) => [...prev, ...late.map((i) => i.file.name)]);
      this.items.update((v) => v.filter((i) => !late.includes(i)));
    }
    this.uploading.set(true);
    const pending = this.items().filter((i) => i.status === 'pending');
    this.runBatch(pending, 0);
  }

  private runBatch(queue: UploadItem[], completed: number) {
    if (queue.length === 0) {
      if (!this.items().some((i) => i.status === 'uploading')) {
        this.uploading.set(false);
      }
      return;
    }

    const total = this.items().filter((i) => i.status !== 'pending').length + queue.length;
    const batch = queue.splice(0, this.CONCURRENT_UPLOADS);
    let batchCompleted = 0;

    batch.forEach((item) => {
      this.uploadItem(item, () => {
        batchCompleted++;
        if (batchCompleted === batch.length) {
          this.runBatch(queue, completed + batch.length);
        }
      });
    });
  }

  retryItem(item: UploadItem) {
    item.status = 'pending';
    this.items.update((v) => [...v]);
    this.uploading.set(true);
    this.uploadItem(item, () => {
      if (!this.items().some((i) => i.status === 'uploading')) {
        this.uploading.set(false);
      }
    });
  }

  private readonly MAX_FILE_BYTES = 9 * 1024 * 1024; // 9 MB — stay under Cloudinary's 10 MB limit
  private readonly MAX_DIMENSION = 4096; // px — keeps full wedding resolution

  private async uploadItem(item: UploadItem, onComplete: () => void) {
    item.status = 'uploading';
    item.progress = 0;
    this.items.update((v) => [...v]);

    let fileToUpload = item.file;
    if (item.file.size > this.MAX_FILE_BYTES) {
      try {
        fileToUpload = await this.compressImage(item.file);
      } catch {
        // compression failed — try uploading original anyway
      }
    }

    this.photoService
      .uploadPhoto(fileToUpload, this.albumId, (pct) => {
        item.progress = pct;
        this.items.update((v) => [...v]);
      })
      .subscribe({
        next: (photo: Photo) => {
          item.status = 'done';
          item.progress = 100;
          this.items.update((v) => [...v]);
          onComplete();
          this.processUploadedPhotoInBackground(photo);
        },
        error: () => {
          item.status = 'error';
          this.items.update((v) => [...v]);
          onComplete();
        },
      });
  }

  private compressImage(file: File): Promise<File> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        let { width, height } = img;
        if (width > this.MAX_DIMENSION || height > this.MAX_DIMENSION) {
          const scale = this.MAX_DIMENSION / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, width, height);

        // Try progressively lower quality until under the size limit
        const tryQuality = (quality: number) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error('Canvas toBlob failed'));
                return;
              }
              if (blob.size <= this.MAX_FILE_BYTES || quality <= 0.4) {
                resolve(new File([blob], file.name, { type: 'image/jpeg' }));
              } else {
                tryQuality(Math.round((quality - 0.1) * 10) / 10);
              }
            },
            'image/jpeg',
            quality,
          );
        };
        tryQuality(0.85);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Image load failed'));
      };
      img.src = objectUrl;
    });
  }

  clearDone() {
    this.items.update((v) =>
      v.filter((i) => {
        if (i.status !== 'done') return true;
        URL.revokeObjectURL(i.preview);
        return false;
      }),
    );
  }

  removeItem(item: UploadItem) {
    URL.revokeObjectURL(item.preview);
    this.items.update((v) => v.filter((i) => i !== item));
  }

  doneCount() {
    return this.items().filter((i) => i.status === 'done').length;
  }

  pendingCount() {
    return this.items().filter((i) => i.status === 'pending').length;
  }

  errorCount() {
    return this.items().filter((i) => i.status === 'error').length;
  }

  /** Finds faces in a new photo in the background and tags the people it already knows. */
  private processUploadedPhotoInBackground(photo: Photo): void {
    if (this.album?.faceRecognitionDisabled) return;
    this.faceService
      .scanPhoto(photo)
      .then(async (scan) => {
        if (!scan.faces.length) return;
        const persons = await firstValueFrom(this.personService.getPersonsByAlbum(this.albumId));
        const faces = this.faceService.tagsFor(scan, persons);
        await firstValueFrom(this.photoService.updatePhotoFaces(photo.id!, faces, scan.faces.length));
      })
      .catch(() => undefined); // best-effort: the People page can scan it again
  }
}
