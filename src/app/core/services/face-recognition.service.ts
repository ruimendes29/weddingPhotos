import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PhotoService, Photo, FaceTag } from './photo.service';
import { Person } from './person.service';
import { cloudinaryUrl } from '../../shared/utils/cloudinary.util';
import { AUTO_TAG, Box, ClusterInput, SAME_PERSON, bestMatch } from '../faces/face-math';
import type { WorkerCommand, WorkerRequest, WorkerResponse, WorkerScan } from '../faces/face-protocol';
import { FaceScan, SCAN_VERSION, getAlbumScans, getScan, putScan } from '../faces/face-store';

export { AUTO_TAG, SAME_PERSON } from '../faces/face-math';
export type { FaceScan } from '../faces/face-store';

/** A detected face with its best person match, in pixels of the analysed image. */
export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  descriptor: Float32Array;
  /** Small JPEG data URL of the face. */
  thumb: string;
  personId: string | null;
  personName: string | null;
  /** Similarity to the matched person (0 when nobody matched). */
  confidence: number;
}

export interface ScanProgress {
  albumId: string;
  done: number;
  total: number;
  errors: number;
  running: boolean;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

@Injectable({ providedIn: 'root' })
export class FaceRecognitionService {
  private photoService = inject(PhotoService);
  private worker?: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private stopRequested = false;
  /** Scans in flight per photo, so two callers never analyse the same photo twice. */
  private inFlight = new Map<string, Promise<FaceScan>>();

  // At most four photos downloading/analysing at once, however many callers ask:
  // enough to hide download time behind the ~0.3 s analysis, and memory stays flat
  // when, say, 160 uploads all want a scan.
  private slots = 4;
  private waiters: (() => void)[] = [];

  /** Album-wide scan state; lives in the service so it survives page changes. */
  progress = signal<ScanProgress | null>(null);

  private call<T>(msg: WorkerCommand): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(new URL('../faces/face.worker', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        const p = this.pending.get(data.id);
        if (!p) return;
        this.pending.delete(data.id);
        data.ok ? p.resolve(data.result) : p.reject(new Error(data.error));
      };
    }
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ ...msg, id } as WorkerRequest);
    });
  }

  /** Loads the models in the worker ahead of the first photo. */
  warm(): Promise<void> {
    return this.call({ type: 'warm' });
  }

  // Same variant the swipe card and lightbox show: often already cached, and no
  // extra Cloudinary transformation per photo.
  private scanSource(photo: Photo): string {
    return cloudinaryUrl(photo.url, 'large');
  }

  private async limited<T>(fn: () => Promise<T>, urgent: boolean): Promise<T> {
    if (this.slots > 0) this.slots--;
    else await new Promise<void>((r) => (urgent ? this.waiters.unshift(r) : this.waiters.push(r)));
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      next ? next() : this.slots++;
    }
  }

  /**
   * Faces of a photo: from this browser's cache, or analysed now and cached.
   * `urgent` jumps the queue (the photo on screen beats a background album scan).
   */
  scanPhoto(photo: Photo, urgent = false): Promise<FaceScan> {
    const id = photo.id!;
    const running = this.inFlight.get(id);
    if (running) return running;
    const job = (async () => {
      const cached = await getScan(id);
      if (cached) return cached;
      const result = await this.limited(
        () => this.call<WorkerScan>({ type: 'scan', url: this.scanSource(photo) }),
        urgent,
      );
      const scan: FaceScan = { ...result, photoId: id, albumId: photo.albumId, v: SCAN_VERSION };
      await putScan(scan);
      return scan;
    })();
    this.inFlight.set(id, job);
    job.finally(() => this.inFlight.delete(id)).catch(() => undefined);
    return job;
  }

  /**
   * Forgets a detection that is not a face, so it never shows or matches again.
   * shortcut: kept only in this browser's IndexedDB like the scans; move to Firestore if several people tag.
   */
  async dropFace(photoId: string, emb: Float32Array): Promise<void> {
    const scan = await getScan(photoId);
    if (!scan) return;
    await putScan({ ...scan, faces: scan.faces.filter((f) => f.emb[0] !== emb[0] || f.emb[1] !== emb[1]) });
  }

  getAlbumScans(albumId: string): Promise<FaceScan[]> {
    return getAlbumScans(albumId);
  }

  /** Embedding of the face inside a box the user drew (pixels of the analysed image). */
  findFaceInBox(photo: Photo, box: Box): Promise<Float32Array | null> {
    return this.call({ type: 'region', url: this.scanSource(photo), box });
  }

  cluster(faces: ClusterInput[], threshold = 0.45): Promise<string[][]> {
    return this.call({ type: 'cluster', faces, threshold });
  }

  /**
   * Analyses every photo of the album that this browser has not analysed yet.
   * Four photos are in flight so downloads overlap with the (serial) analysis.
   */
  async scanAlbum(albumId: string, photos: Photo[]): Promise<void> {
    if (this.progress()?.running) return;
    const done = new Set((await getAlbumScans(albumId)).map((s) => s.photoId));
    const queue = photos.filter((p) => p.id && !done.has(p.id));
    this.stopRequested = false;
    this.progress.set({ albumId, done: 0, total: queue.length, errors: 0, running: queue.length > 0 });
    const next = async (): Promise<void> => {
      while (queue.length && !this.stopRequested) {
        const photo = queue.shift()!;
        try {
          await this.scanPhoto(photo);
          this.bump('done');
        } catch {
          this.bump('errors');
        }
      }
    };
    await Promise.all([next(), next(), next(), next()]);
    this.progress.update((p) => (p ? { ...p, running: false } : p));
  }

  stopScan() {
    this.stopRequested = true;
  }

  private bump(field: 'done' | 'errors') {
    this.progress.update((p) => (p ? { ...p, done: p.done + 1, errors: p.errors + (field === 'errors' ? 1 : 0) } : p));
  }

  // ── Matching ───────────────────────────────────────────────────────────────

  private candidates(persons: Person[]) {
    return persons.filter((p) => p.samples.length).map((p) => ({ id: p.id!, samples: p.samples }));
  }

  /** Faces of a photo with boxes and the best person match, for tagging by hand. */
  async detectFacesForTagging(
    photo: Photo,
    persons: Person[],
  ): Promise<{ faces: FaceBox[]; naturalWidth: number; naturalHeight: number }> {
    const scan = await this.scanPhoto(photo, true);
    const candidates = this.candidates(persons);
    const faces = scan.faces.map((f): FaceBox => {
      const m = bestMatch(f.emb, candidates);
      const person = m && m.similarity >= SAME_PERSON ? persons.find((p) => p.id === m.id) : undefined;
      return {
        x: f.box.x,
        y: f.box.y,
        width: f.box.w,
        height: f.box.h,
        descriptor: f.emb,
        thumb: f.thumb,
        personId: person?.id ?? null,
        personName: person?.name ?? null,
        confidence: person ? m!.similarity : 0,
      };
    });
    return { faces, naturalWidth: scan.width, naturalHeight: scan.height };
  }

  /** Tags a photo should carry: the ones it has plus confident automatic matches. */
  tagsFor(scan: FaceScan, persons: Person[], existing: FaceTag[] = []): FaceTag[] {
    const tags = new Map(existing.map((t) => [t.personId, t]));
    const candidates = this.candidates(persons);
    for (const f of scan.faces) {
      const m = bestMatch(f.emb, candidates);
      if (!m || m.similarity < AUTO_TAG || tags.has(m.id)) continue;
      const person = persons.find((p) => p.id === m.id)!;
      tags.set(m.id, { personId: m.id, personName: person.name, confidence: Number(m.similarity.toFixed(3)) });
    }
    return [...tags.values()];
  }

  /**
   * Re-matches every analysed photo against the people and saves new tags.
   * Pure maths over cached vectors: seconds, not minutes. Returns photos changed.
   */
  async tagAlbum(albumId: string, photos: Photo[], persons: Person[]): Promise<number> {
    const scans = new Map((await getAlbumScans(albumId)).map((s) => [s.photoId, s]));
    const updates: { id: string; faces: FaceTag[]; faceCount: number }[] = [];
    for (const photo of photos) {
      const scan = scans.get(photo.id!);
      if (!scan) continue;
      const faces = this.tagsFor(scan, persons, photo.faces ?? []);
      const before = new Set((photo.faces ?? []).map((t) => t.personId));
      const changed =
        faces.length !== before.size || faces.some((t) => !before.has(t.personId)) || photo.faceCount !== scan.faces.length;
      if (changed) updates.push({ id: photo.id!, faces, faceCount: scan.faces.length });
    }
    if (updates.length) await firstValueFrom(this.photoService.setManyPhotoFaces(updates));
    return updates.length;
  }
}
