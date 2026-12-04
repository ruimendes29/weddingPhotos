import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CloudinaryPipe } from '../../shared/pipes/cloudinary.pipe';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  PhotoService,
  Photo,
  Album,
  AlbumCategory,
  FaceTag,
} from '../../core/services/photo.service';
import { PersonService, Person } from '../../core/services/person.service';
import { AUTO_TAG, FaceRecognitionService } from '../../core/services/face-recognition.service';
import { TopbarComponent } from '../../shared/components/topbar/topbar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';

interface SwipeFaceBox {
  cssLeft: number;
  cssTop: number;
  cssWidth: number;
  cssHeight: number;
  /** SFace embedding; null for a box drawn by hand. */
  descriptor: Float32Array | null;
  /** Face crop as a data URL; null for a box drawn by hand. */
  thumb: string | null;
  personId: string | null;
  personName: string | null;
  confidence: number;
  saved: boolean;
  inputValue: string;
  saving: boolean;
  showSuggestions: boolean;
  suggestions: Person[];
  hovered: boolean;
  inputFocused: boolean;
  pinned: boolean;
  manual: boolean;
}

@Component({
  selector: 'app-swipe',
  standalone: true,
  imports: [CloudinaryPipe, FormsModule, RouterLink, TopbarComponent, IconComponent],
  templateUrl: './swipe.component.html',
  styleUrl: './swipe.component.scss',
})
export class SwipeComponent implements OnInit, OnDestroy {
  private photoService = inject(PhotoService);
  private personService = inject(PersonService);
  private faceService = inject(FaceRecognitionService);
  private route = inject(ActivatedRoute);

  albumId = '';
  album = signal<Album | null>(null);
  categories = signal<AlbumCategory[]>([]);
  photos = signal<Photo[]>([]);
  /** When true, only photos that had no category when the mode was turned on are shown. */
  onlyUncategorized = signal(false);
  private allSorted: Photo[] = [];
  private uncategorizedIds: Set<string> | null = null;
  persons = signal<Person[]>([]);
  currentIndex = signal(0);
  loading = signal(true);
  finished = signal(false);
  detectedFaces = signal<SwipeFaceBox[]>([]);
  detectingFaces = signal(false);
  /** Hides every face box, to look at the photo itself. */
  showFaces = signal(true);

  readonly autoTag = AUTO_TAG;
  faceInputFocused = false;
  private faceCache = new Map<string, SwipeFaceBox[]>();
  /**
   * Boxes drawn by hand, per photo. Re-detection rebuilds the list from the scan,
   * which never has them, so they are merged back in each time.
   * shortcut: kept only for this visit; store them with the scan if they must survive a reload.
   */
  private manualBoxes = new Map<string, SwipeFaceBox[]>();
  private loadingSet = new Set<string>();
  private detectionVersion = 0;
  private photoDimensions = new Map<string, { w: number; h: number }>();
  tagError = signal<string | null>(null);

  // Drag state
  isDragging = signal(false);
  dragX = signal(0);
  dragY = signal(0);
  startX = 0;
  startY = 0;

  // Draw state
  drawingMode = signal(false);
  drawBox = signal<{ left: number; top: number; width: number; height: number } | null>(null);
  private isDrawing = false;
  private drawStartX = 0;
  private drawStartY = 0;
  private drawCurrentX = 0;
  private drawCurrentY = 0;
  private drawStackRect: DOMRect | null = null;

  ngOnInit() {
    this.albumId = this.route.snapshot.paramMap.get('albumId') ?? '';
    this.photoService.getAlbumById(this.albumId).subscribe((album) => {
      this.album.set(album);
      this.categories.set(album?.categories ?? []);
    });
    const startPhotoId = this.route.snapshot.queryParamMap.get('startAt');
    const startUncategorized = this.route.snapshot.queryParamMap.get('uncategorized') === '1';
    let firstLoad = true;
    this.photoService.getAlbumPhotos(this.albumId).subscribe((p) => {
      this.allSorted = [...p].sort((a, b) => a.name.localeCompare(b.name));
      if (firstLoad && startUncategorized) this.captureUncategorized();
      this.applyPhotoFilter();
      this.loading.set(false);
      if (firstLoad && startPhotoId) {
        const idx = this.photos().findIndex((ph) => ph.id === startPhotoId);
        if (idx > 0) this.currentIndex.set(idx);
      }
      firstLoad = false;
      this.triggerFaceDetection();
    });
    this.personService.getPersonsByAlbum(this.albumId).subscribe((persons) => {
      this.persons.set(persons);
      // Descriptors changed — clear cache so all photos are re-detected
      // with the latest person references and show accurate suggestions.
      // Also clear loadingSet and bump detectionVersion so any in-flight
      // detections (which used stale persons data) are discarded and a
      // fresh detection can start immediately with the updated descriptors.
      this.faceCache.clear();
      this.loadingSet.clear();
      this.detectionVersion++;
      this.triggerFaceDetection();
    });

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('touchmove', this.onTouchMove, { passive: false });
    window.addEventListener('touchend', this.onTouchEnd);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('mousemove', this.onDrawWindowMouseMove);
    window.addEventListener('mouseup', this.onDrawWindowMouseUp);
  }

  ngOnDestroy() {
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('mousemove', this.onDrawWindowMouseMove);
    window.removeEventListener('mouseup', this.onDrawWindowMouseUp);
  }

  // ── Card helpers ───────────────────────────────────────────────────────────

  visibleCards(): Photo[] {
    return this.photos().slice(this.currentIndex(), this.currentIndex() + 3);
  }

  currentPhoto(): Photo | undefined {
    return this.photos()[this.currentIndex()];
  }

  /** Share of the deck already passed, for the progress bar. */
  progress(): number {
    const n = this.photos().length;
    return n ? ((this.finished() ? n : this.currentIndex()) / n) * 100 : 0;
  }

  /** Named people in the current photo, for the side panel. */
  photoPeople(): { id: string; name: string; thumb: string | null }[] {
    const people = new Map<string, { id: string; name: string; thumb: string | null }>();
    for (const f of this.detectedFaces()) {
      if (f.saved && f.personId && f.personName && !people.get(f.personId)?.thumb) {
        people.set(f.personId, { id: f.personId, name: f.personName, thumb: f.thumb });
      }
    }
    // Tags without a box on screen (e.g. a hand-drawn box from an earlier visit).
    for (const t of this.currentPhoto()?.faces ?? []) {
      if (!people.has(t.personId)) people.set(t.personId, { id: t.personId, name: t.personName, thumb: null });
    }
    return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** True while any name is being saved, for the wait cursor. */
  savingFace(): boolean {
    return this.detectedFaces().some((f) => f.saving);
  }

  categorizedCount(): number {
    return this.photos().filter((p) => p.categories?.length).length;
  }

  // ── Uncategorized mode ─────────────────────────────────────────────────────

  private captureUncategorized() {
    this.uncategorizedIds = new Set(
      this.allSorted.filter((p) => !p.categories?.length).map((p) => p.id!),
    );
    this.onlyUncategorized.set(true);
  }

  // The id set is frozen when the mode starts, so photos don't vanish from the
  // deck as soon as they receive a category.
  private applyPhotoFilter() {
    const ids = this.onlyUncategorized() ? this.uncategorizedIds : null;
    this.photos.set(ids ? this.allSorted.filter((p) => ids.has(p.id!)) : this.allSorted);
  }

  toggleOnlyUncategorized() {
    if (this.onlyUncategorized()) {
      this.onlyUncategorized.set(false);
      this.uncategorizedIds = null;
    } else {
      this.captureUncategorized();
    }
    this.applyPhotoFilter();
    this.currentIndex.set(0);
    this.finished.set(this.photos().length === 0);
    this.detectedFaces.set([]);
    this.triggerFaceDetection();
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  private onKeyDown = (event: KeyboardEvent) => {
    if (this.faceInputFocused) return;
    if (this.finished() || this.loading() || this.photos().length === 0) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      this.next();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'z') {
      event.preventDefault();
      this.previous();
    } else {
      const slot = Number(event.key);
      if (slot >= 1 && slot <= 4) {
        const cat = this.categories().find((c) => c.slot === slot);
        if (cat) {
          event.preventDefault();
          this.toggleCategory(cat.id);
        }
      }
    }
  };

  // ── Drag logic ─────────────────────────────────────────────────────────────

  dragTransform(): string {
    const x = this.dragX();
    const y = this.dragY();
    const rotate = x * 0.08;
    return `translate(${x}px, ${y}px) rotate(${rotate}deg)`;
  }

  startDrag(event: MouseEvent) {
    if (this.faceInputFocused || this.drawingMode()) return;
    this.isDragging.set(true);
    this.startX = event.clientX;
    this.startY = event.clientY;
  }

  startDragTouch(event: TouchEvent) {
    if (this.faceInputFocused || this.drawingMode()) return;
    this.isDragging.set(true);
    this.startX = event.touches[0].clientX;
    this.startY = event.touches[0].clientY;
  }

  private onMouseMove = (event: MouseEvent) => {
    if (!this.isDragging()) return;
    this.dragX.set(event.clientX - this.startX);
    this.dragY.set(event.clientY - this.startY);
  };

  private onMouseUp = () => {
    if (!this.isDragging()) return;
    this.isDragging.set(false);
    this.evaluateDrag();
  };

  private onTouchMove = (event: TouchEvent) => {
    if (!this.isDragging()) return;
    event.preventDefault();
    this.dragX.set(event.touches[0].clientX - this.startX);
    this.dragY.set(event.touches[0].clientY - this.startY);
  };

  private onTouchEnd = () => {
    if (!this.isDragging()) return;
    this.isDragging.set(false);
    this.evaluateDrag();
  };

  private evaluateDrag() {
    const threshold = 80;
    // Like a carousel: drag left to go forward, drag right to go back.
    if (this.dragX() < -threshold) {
      this.next();
    } else if (this.dragX() > threshold) {
      this.previous();
    }
    this.dragX.set(0);
    this.dragY.set(0);
  }

  // ── Categories ─────────────────────────────────────────────────────────────

  hasCategory(catId: string): boolean {
    return this.currentPhoto()?.categories?.includes(catId) ?? false;
  }

  toggleCategory(catId: string) {
    const photo = this.currentPhoto();
    if (!photo) return;
    const curr = new Set(photo.categories ?? []);
    curr.has(catId) ? curr.delete(catId) : curr.add(catId);
    const newCats = [...curr];
    this.photos.update((arr) =>
      arr.map((p, i) => (i === this.currentIndex() ? { ...p, categories: newCats } : p)),
    );
    this.photoService.setPhotoCategories(photo.id!, newCats, this.categories()).subscribe();
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  next() {
    if (!this.currentPhoto()) return;
    this.advance();
  }

  previous() {
    if (this.currentIndex() === 0) return;
    if (this.finished()) this.finished.set(false);
    this.detectedFaces.set([]);
    this.currentIndex.update((i) => i - 1);
    this.triggerFaceDetection();
  }

  private advance() {
    const next = this.currentIndex() + 1;
    this.detectedFaces.set([]);
    this.detectingFaces.set(false);
    if (next >= this.photos().length) {
      this.finished.set(true);
    } else {
      this.currentIndex.set(next);
      this.triggerFaceDetection();
    }
  }

  restart() {
    this.currentIndex.set(0);
    this.finished.set(false);
    this.detectedFaces.set([]);
    this.triggerFaceDetection();
  }

  // ── Face detection ─────────────────────────────────────────────────────────

  private triggerFaceDetection() {
    if (this.album()?.faceRecognitionDisabled) {
      this.detectedFaces.set([]);
      return;
    }
    const idx = this.currentIndex();
    const photo = this.photos()[idx];
    if (!photo || this.finished()) {
      this.detectedFaces.set([]);
      return;
    }

    const cached = this.faceCache.get(photo.id!);
    if (cached) {
      // Cache hit — show immediately, no spinner needed.
      this.detectedFaces.set(cached);
    } else {
      // No cache (first load or persons updated). Keep whatever faces are
      // currently displayed so saved (green) boxes stay visible while the
      // background detection runs. Only the spinner appears.
      this.detectingFaces.set(true);
      this.detectAndCache(photo);
    }

    // Pre-detect next photo so it's ready when user swipes
    const next = this.photos()[idx + 1];
    if (next?.id) this.detectAndCache(next);
  }

  private buildBoxes(
    faces: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
      descriptor: Float32Array;
      thumb: string;
      personId: string | null;
      personName: string | null;
      confidence: number;
    }>,
    naturalWidth: number,
    naturalHeight: number,
  ): SwipeFaceBox[] {
    const cardEl = document.querySelector('.card.top') as HTMLElement | null;
    const containerW = cardEl?.clientWidth ?? 340;
    const containerH = cardEl?.clientHeight ?? 480;
    const scale = Math.min(containerW / naturalWidth, containerH / naturalHeight);
    const offsetX = (containerW - naturalWidth * scale) / 2;
    const offsetY = (containerH - naturalHeight * scale) / 2;
    return faces.map((f) => ({
      cssLeft: Math.round(offsetX + f.x * scale),
      cssTop: Math.round(offsetY + f.y * scale),
      cssWidth: Math.round(f.width * scale),
      cssHeight: Math.round(f.height * scale),
      descriptor: f.descriptor,
      thumb: f.thumb,
      personId: f.personId,
      personName: f.personName,
      confidence: f.confidence,
      saved: f.confidence >= AUTO_TAG,
      inputValue: f.confidence > 0 && f.confidence < AUTO_TAG ? (f.personName ?? '') : '',
      saving: false,
      showSuggestions: false,
      suggestions: [],
      hovered: false,
      inputFocused: false,
      pinned: false,
      manual: false,
    }));
  }

  private async detectAndCache(photo: Photo): Promise<void> {
    if (!photo.id || this.loadingSet.has(photo.id) || this.faceCache.has(photo.id)) return;
    const version = this.detectionVersion;
    this.loadingSet.add(photo.id);
    const isCurrentPhoto = this.currentPhoto()?.id === photo.id;
    if (isCurrentPhoto) this.detectingFaces.set(true);
    try {
      const { faces, naturalWidth, naturalHeight } = await this.faceService.detectFacesForTagging(
        photo,
        this.persons(),
      );
      // Discard if persons were updated while we were detecting (stale data).
      if (this.detectionVersion !== version) {
        if (this.currentPhoto()?.id === photo.id) this.detectingFaces.set(false);
        return;
      }
      this.photoDimensions.set(photo.id, { w: naturalWidth, h: naturalHeight });
      const boxes = this.buildBoxes(faces, naturalWidth, naturalHeight);

      // Any person already confirmed in this photo (manually tagged or
      // previously auto-matched) should always show as saved, regardless of
      // detection confidence from this run. We read from the up-to-date
      // photos signal so we see tags saved while this detection was in-flight.
      const confirmedIds = new Set(
        (this.photos().find((p) => p.id === photo.id)?.faces ?? []).map((f) => f.personId),
      );
      boxes.forEach((b) => {
        if (b.personId && confirmedIds.has(b.personId)) {
          b.saved = true;
        }
      });
      boxes.push(...(this.manualBoxes.get(photo.id) ?? []));

      this.faceCache.set(photo.id, boxes);
      if (this.currentPhoto()?.id === photo.id && !this.finished()) {
        this.detectedFaces.set(boxes);
        this.detectingFaces.set(false);
      }

      // Persist auto-matched faces (confidence >= AUTO_TAG) to Firestore so they
      // are queryable via the person filter in the album view.
      const autoMatched: FaceTag[] = boxes
        .filter((b) => b.saved && b.personId && b.personName)
        .map((b) => ({
          personId: b.personId!,
          personName: b.personName!,
          confidence: b.confidence,
        }));
      if (autoMatched.length > 0) {
        const existing = photo.faces ?? [];
        const existingIds = new Set(existing.map((f) => f.personId));
        const newTags = autoMatched.filter((t) => !existingIds.has(t.personId));
        if (newTags.length > 0) {
          const merged = [...existing, ...newTags];
          await firstValueFrom(this.photoService.updatePhotoFaces(photo.id!, merged, faces.length));
          this.photos.update((arr) =>
            arr.map((p) =>
              p.id === photo.id
                ? { ...p, faces: merged, faceCount: faces.length, facesProcessed: true }
                : p,
            ),
          );
        }
      }
    } catch {
      // silent
    } finally {
      this.loadingSet.delete(photo.id!);
      if (this.currentPhoto()?.id === photo.id) this.detectingFaces.set(false);
    }
  }

  // ── Face tagging ───────────────────────────────────────────────────────────

  onFaceInput(face: SwipeFaceBox) {
    const val = face.inputValue.trim().toLowerCase();
    if (val.length >= 1) {
      face.suggestions = this.persons()
        .filter((p) => p.name.toLowerCase().includes(val))
        .slice(0, 5);
      face.showSuggestions = face.suggestions.length > 0;
    } else {
      face.suggestions = [];
      face.showSuggestions = false;
    }
    this.detectedFaces.update((f) => [...f]);
  }

  onFaceInputBlur(face: SwipeFaceBox) {
    this.faceInputFocused = false;
    face.inputFocused = false;
    setTimeout(() => {
      face.showSuggestions = false;
      this.detectedFaces.update((f) => [...f]);
    }, 150);
  }

  async tagFace(face: SwipeFaceBox, name?: string) {
    const tagName = (name ?? face.inputValue).trim();
    if (!tagName || face.saving) return;
    // Same name on a green face: nothing to change, just close the field.
    if (face.saved && face.personName?.toLowerCase() === tagName.toLowerCase()) {
      this.onFaceClick(face);
      return;
    }
    const previousId = face.saved ? face.personId : null;

    face.saving = true;
    face.showSuggestions = false;
    this.detectedFaces.update((f) => [...f]);

    try {
      const persons = this.persons();
      let person = persons.find((p) => p.name.toLowerCase() === tagName.toLowerCase());
      if (!person) {
        person = await firstValueFrom(this.personService.addPerson(tagName, this.albumId));
      }
      // The writes below don't depend on each other, so they run together.
      const writes: Promise<unknown>[] = [];
      if (face.descriptor) {
        writes.push(firstValueFrom(this.personService.addSamples(person!.id!, [face.descriptor])));
      } else if (face.manual) {
        // Hand-drawn box: finding the face in it downloads and analyses the photo
        // again (~1 s), so it learns in the background instead of holding the box.
        this.learnFromManualBox(face, person!.id!).catch((err) => console.error('[tagFace] sample:', err));
      }

      // Renaming a green face: the old person loses this sample, and the photo
      // tag when no other face here is that person.
      const renamedFrom = previousId && previousId !== person!.id ? previousId : null;
      if (renamedFrom && face.descriptor) {
        writes.push(firstValueFrom(this.personService.removeSample(renamedFrom, face.descriptor)));
      }
      const dropRenamed =
        !!renamedFrom && !this.detectedFaces().some((f) => f !== face && f.saved && f.personId === renamedFrom);

      const photo = this.currentPhoto();
      if (photo) {
        const existingFaces: FaceTag[] = photo.faces ?? [];
        const newTag: FaceTag = {
          personId: person!.id!,
          personName: person!.name,
          confidence: 1.0,
        };
        const merged = [
          ...existingFaces.filter((f) => f.personId !== person!.id! && !(dropRenamed && f.personId === renamedFrom)),
          newTag,
        ];
        const faceCount = this.detectedFaces().length;
        writes.push(firstValueFrom(this.photoService.updatePhotoFaces(photo.id!, merged, faceCount)));
        await Promise.all(writes);
        this.photos.update((arr) =>
          arr.map((p) => (p.id === photo.id ? { ...p, faces: merged, faceCount, facesProcessed: true } : p)),
        );
        // Invalidate cache so undo shows the updated tags
        this.faceCache.delete(photo.id!);

        face.saved = true;
        face.pinned = false;
        face.personId = person!.id!;
        face.personName = person!.name;
        face.inputValue = person!.name;
        face.hovered = false;
        face.saving = false;

        // Patch the signal so the box turns green immediately, before the
        // background re-detection (triggered by the Firestore onSnapshot)
        // completes and delivers updated boxes.
        // Manual boxes use cssLeft/cssTop as the unique key since descriptor is empty.
        const isManual = face.manual;
        const d0 = face.descriptor?.[0],
          d1 = face.descriptor?.[1];
        const mLeft = face.cssLeft,
          mTop = face.cssTop;
        this.detectedFaces.update((current) => {
          const i = isManual
            ? current.findIndex((f) => f.manual && f.cssLeft === mLeft && f.cssTop === mTop)
            : current.findIndex((f) => !!f.descriptor && f.descriptor[0] === d0 && f.descriptor[1] === d1);
          if (i !== -1) {
            const arr = [...current];
            arr[i] = {
              ...arr[i],
              saved: true,
              pinned: false,
              personId: person!.id!,
              personName: person!.name,
              inputValue: person!.name,
              hovered: false,
              saving: false,
            };
            return arr;
          }
          return [...current, { ...face }];
        });
      }
    } catch (err) {
      console.error('[tagFace] failed:', err);
      this.tagError.set('Não foi possível guardar o nome desta cara. Tenta outra vez.');
      setTimeout(() => this.tagError.set(null), 5000);
    } finally {
      if (!face.saved) face.saving = false;
      this.detectedFaces.update((f) => [...f]);
    }
  }

  onFaceEnter(face: SwipeFaceBox) {
    face.hovered = true;
    this.detectedFaces.update((f) => [...f]);
  }

  onFaceLeave(face: SwipeFaceBox, event: MouseEvent) {
    const overlay = event.currentTarget as HTMLElement;
    if (overlay.contains(event.relatedTarget as Node)) return;
    if (!face.pinned && !face.inputFocused && !face.showSuggestions) {
      face.hovered = false;
      this.detectedFaces.update((f) => [...f]);
    }
  }

  /** Adds a sample from the face found inside a hand-drawn box, if there is one. */
  private async learnFromManualBox(face: SwipeFaceBox, personId: string) {
    const photo = this.currentPhoto();
    const dims = photo?.id ? this.photoDimensions.get(photo.id) : null;
    if (!photo || !dims) return;
    const cardEl = document.querySelector('.card.top') as HTMLElement | null;
    const containerW = cardEl?.clientWidth ?? 340;
    const containerH = cardEl?.clientHeight ?? 480;
    const scale = Math.min(containerW / dims.w, containerH / dims.h);
    const offsetX = (containerW - dims.w * scale) / 2;
    const offsetY = (containerH - dims.h * scale) / 2;
    const regionDescriptor = await this.faceService.findFaceInBox(photo, {
      x: (face.cssLeft - offsetX) / scale,
      y: (face.cssTop - offsetY) / scale,
      w: face.cssWidth / scale,
      h: face.cssHeight / scale,
    });
    if (regionDescriptor) {
      await firstValueFrom(this.personService.addSamples(personId, [regionDescriptor]));
    }
  }

  /** Clicking a face opens its name field (to name or rename it); clicking it again closes it. */
  onFaceClick(face: SwipeFaceBox, event?: Event) {
    if (face.pinned) {
      face.pinned = false;
      face.hovered = false;
      face.showSuggestions = false;
      face.inputFocused = false;
      this.faceInputFocused = false;
      (document.activeElement as HTMLElement | null)?.blur();
    } else {
      face.hovered = true;
      face.pinned = true;
      if (face.saved) face.inputValue = face.personName ?? '';
      this.focusFaceInput((event?.currentTarget as HTMLElement | null)?.closest('.face'));
    }
    this.detectedFaces.update((f) => [...f]);
  }

  /** Focuses (and selects) the name field of a face box once it has rendered. */
  private focusFaceInput(box: Element | null | undefined) {
    setTimeout(() => {
      const input = box?.querySelector<HTMLInputElement>('.face__input');
      input?.focus();
      input?.select();
    });
  }

  /** "Não é uma cara": the box goes away for good, with any tag or sample it gave. */
  async notAFace(face: SwipeFaceBox) {
    const photo = this.currentPhoto();
    if (!photo?.id || face.saving) return;
    face.saving = true;
    this.faceInputFocused = false;
    try {
      if (face.descriptor) await this.faceService.dropFace(photo.id, face.descriptor);
      const rest = this.detectedFaces().filter((f) => f !== face);
      this.detectedFaces.set(rest);
      this.faceCache.set(photo.id, rest);
      this.manualBoxes.set(photo.id, (this.manualBoxes.get(photo.id) ?? []).filter((f) => f !== face));

      const oldId = face.saved ? face.personId : null;
      if (oldId && face.descriptor) {
        await firstValueFrom(this.personService.removeSample(oldId, face.descriptor));
      }
      const keepOld = !oldId || rest.some((f) => f.saved && f.personId === oldId);
      const faces = (photo.faces ?? []).filter((f) => keepOld || f.personId !== oldId);
      await firstValueFrom(this.photoService.updatePhotoFaces(photo.id, faces, rest.length));
      this.photos.update((arr) =>
        arr.map((p) => (p.id === photo.id ? { ...p, faces, faceCount: rest.length, facesProcessed: true } : p)),
      );
    } catch (err) {
      console.error('[notAFace] failed:', err);
      face.saving = false;
      this.tagError.set('Não foi possível tirar esta cara. Tenta outra vez.');
      setTimeout(() => this.tagError.set(null), 5000);
    }
  }

  get uncertainFaces(): SwipeFaceBox[] {
    return this.detectedFaces().filter(
      (f) => !f.saved && f.confidence > 0 && !!f.personId && !!f.personName,
    );
  }

  confirmingAll = signal(false);

  async confirmAllUncertain() {
    const toConfirm = this.uncertainFaces;
    if (!toConfirm.length || this.confirmingAll()) return;
    this.confirmingAll.set(true);
    try {
      for (const face of toConfirm) {
        if (!face.saved && face.personName) {
          await this.tagFace(face, face.personName);
        }
      }
    } finally {
      this.confirmingAll.set(false);
    }
  }

  // ── Manual face drawing ────────────────────────────────────────────────────

  toggleDrawMode() {
    this.drawingMode.update((v) => !v);
    if (!this.drawingMode()) this.drawBox.set(null);
  }

  onDrawMouseDown(event: MouseEvent) {
    event.stopPropagation();
    const overlay = event.currentTarget as HTMLElement;
    this.drawStackRect = overlay.getBoundingClientRect();
    this.isDrawing = true;
    this.drawStartX = event.clientX - this.drawStackRect.left;
    this.drawStartY = event.clientY - this.drawStackRect.top;
    this.drawCurrentX = this.drawStartX;
    this.drawCurrentY = this.drawStartY;
    this.drawBox.set({ left: this.drawStartX, top: this.drawStartY, width: 0, height: 0 });
  }

  onDrawTouchStart(event: TouchEvent) {
    event.stopPropagation();
    event.preventDefault();
    const overlay = event.currentTarget as HTMLElement;
    this.drawStackRect = overlay.getBoundingClientRect();
    this.isDrawing = true;
    this.drawStartX = event.touches[0].clientX - this.drawStackRect.left;
    this.drawStartY = event.touches[0].clientY - this.drawStackRect.top;
    this.drawCurrentX = this.drawStartX;
    this.drawCurrentY = this.drawStartY;
    this.drawBox.set({ left: this.drawStartX, top: this.drawStartY, width: 0, height: 0 });
  }

  onDrawTouchMove(event: TouchEvent) {
    if (!this.isDrawing || !this.drawStackRect) return;
    event.preventDefault();
    this.drawCurrentX = event.touches[0].clientX - this.drawStackRect.left;
    this.drawCurrentY = event.touches[0].clientY - this.drawStackRect.top;
    this.updateDrawBox();
  }

  onDrawTouchEnd() {
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.finalizeDrawBox();
  }

  private onDrawWindowMouseMove = (event: MouseEvent) => {
    if (!this.isDrawing || !this.drawStackRect) return;
    this.drawCurrentX = event.clientX - this.drawStackRect.left;
    this.drawCurrentY = event.clientY - this.drawStackRect.top;
    this.updateDrawBox();
  };

  private onDrawWindowMouseUp = () => {
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.finalizeDrawBox();
  };

  private updateDrawBox() {
    this.drawBox.set({
      left: Math.min(this.drawStartX, this.drawCurrentX),
      top: Math.min(this.drawStartY, this.drawCurrentY),
      width: Math.abs(this.drawCurrentX - this.drawStartX),
      height: Math.abs(this.drawCurrentY - this.drawStartY),
    });
  }

  private finalizeDrawBox() {
    const box = this.drawBox();
    this.drawBox.set(null);
    if (!box || box.width < 20 || box.height < 20) return;
    const newFace: SwipeFaceBox = {
      cssLeft: Math.round(box.left),
      cssTop: Math.round(box.top),
      cssWidth: Math.round(box.width),
      cssHeight: Math.round(box.height),
      descriptor: null,
      thumb: null,
      personId: null,
      personName: null,
      confidence: 0,
      saved: false,
      inputValue: '',
      saving: false,
      showSuggestions: false,
      suggestions: [],
      hovered: true,
      inputFocused: false,
      pinned: true,
      manual: true,
    };
    const photoId = this.currentPhoto()?.id;
    if (!photoId) return;
    this.manualBoxes.set(photoId, [...(this.manualBoxes.get(photoId) ?? []), newFace]);
    this.detectedFaces.update((faces) => [...faces, newFace]);
    this.faceCache.set(photoId, this.detectedFaces());
    this.drawingMode.set(false);
    // The new box is the last one in the stack.
    setTimeout(() => {
      const boxes = document.querySelectorAll('.card-stack .face');
      this.focusFaceInput(boxes[boxes.length - 1]);
    });
  }
}
