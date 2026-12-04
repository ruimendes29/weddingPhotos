import { Injectable, inject } from '@angular/core';
import {
  Firestore,
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  onSnapshot,
  writeBatch,
  Query,
} from '@angular/fire/firestore';
import { Auth } from '@angular/fire/auth';
import { HttpClient, HttpEventType } from '@angular/common/http';
import { Observable, from, filter, switchMap, tap, map } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface AlbumCategory {
  id: string;
  slot: 1 | 2 | 3 | 4;
  emoji: string;
  label: string;
  /** Photos only in hidden categories are never shown to guests. */
  hidden?: boolean;
}

/**
 * A photo is visible to guests (isPublic) when it has at least one category
 * that is not hidden. isPublic is derived — never set directly from the UI.
 */
export function isShareable(categoryIds: string[], albumCategories: AlbumCategory[]): boolean {
  return categoryIds.some((id) => {
    const cat = albumCategories.find((c) => c.id === id);
    return !!cat && !cat.hidden;
  });
}

export interface FaceTag {
  personId: string;
  personName: string;
  confidence: number;
}

export interface Photo {
  id?: string;
  name: string;
  url: string;
  cloudinaryId: string;
  isPublic: boolean;
  ownerId: string;
  albumId: string;
  uploadedAt: any;
  categories?: string[];
  faces?: FaceTag[];
  faceCount?: number;
  facesProcessed?: boolean;
}

export interface Album {
  id?: string;
  name: string; // primary name (backward compat)
  names?: Record<string, string>; // localized names keyed by lang code
  ownerId: string;
  shareToken: string;
  createdAt: any;
  categories?: AlbumCategory[];
  faceRecognitionDisabled?: boolean;
}

export interface ShareLink {
  id?: string;
  albumId: string;
  ownerId: string;
  token: string;
  mode: 'all' | 'categories';
  categoryIds: string[];
  label: string;
  createdAt: any;
}

@Injectable({ providedIn: 'root' })
export class PhotoService {
  private firestore = inject(Firestore);
  private auth = inject(Auth);
  private http = inject(HttpClient);

  private get uid(): string {
    return this.auth.currentUser!.uid;
  }

  // ── Albums ──────────────────────────────────────────────────────────────────

  createAlbum(names: Record<string, string>): Observable<any> {
    const uid = this.uid;
    const token = this.generateToken();
    const albumsRef = collection(this.firestore, 'albums');
    const primaryName = Object.values(names).find((v) => v.trim()) ?? '';
    return from(
      addDoc(albumsRef, {
        name: primaryName,
        names,
        ownerId: uid,
        shareToken: token,
        createdAt: serverTimestamp(),
      }),
    );
  }

  renameAlbum(albumId: string, names: Record<string, string>): Observable<void> {
    const primaryName = Object.values(names).find((v) => v.trim()) ?? '';
    return from(updateDoc(doc(this.firestore, 'albums', albumId), { name: primaryName, names }));
  }

  deleteAlbum(albumId: string): Observable<void> {
    return from(deleteDoc(doc(this.firestore, 'albums', albumId)));
  }

  toggleAlbumFaceRecognition(albumId: string, disabled: boolean): Observable<void> {
    return from(
      updateDoc(doc(this.firestore, 'albums', albumId), { faceRecognitionDisabled: disabled }),
    );
  }

  getUserAlbums(): Observable<Album[]> {
    const uid = this.uid;
    const albumsRef = collection(this.firestore, 'albums');
    const q = query(albumsRef, where('ownerId', '==', uid), orderBy('createdAt', 'desc'));
    return this.snapshots$<Album>(q);
  }

  getAlbumByToken(token: string): Observable<Album[]> {
    const albumsRef = collection(this.firestore, 'albums');
    const q = query(albumsRef, where('shareToken', '==', token));
    return this.snapshots$<Album>(q);
  }

  // ── Photos ──────────────────────────────────────────────────────────────────

  uploadPhoto(file: File, albumId: string, onProgress?: (pct: number) => void): Observable<Photo> {
    const uid = this.uid;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', environment.cloudinary.uploadPreset);
    formData.append('folder', `photo-swipe/${uid}/${albumId}`);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${environment.cloudinary.cloudName}/image/upload`;

    return this.http
      .post<any>(uploadUrl, formData, { reportProgress: true, observe: 'events' })
      .pipe(
        tap((event) => {
          if (event.type === HttpEventType.UploadProgress && event.total) {
            onProgress?.(Math.round((event.loaded / event.total) * 100));
          }
        }),
        filter((event) => event.type === HttpEventType.Response),
        switchMap((event: any) => {
          const { secure_url: url, public_id: cloudinaryId } = event.body;
          const photosRef = collection(this.firestore, 'photos');
          return from(
            addDoc(photosRef, {
              name: file.name,
              url,
              cloudinaryId,
              isPublic: false,
              ownerId: uid,
              albumId,
              uploadedAt: serverTimestamp(),
            }),
          ).pipe(
            map(
              (docRef) =>
                ({
                  id: docRef.id,
                  name: file.name,
                  url,
                  cloudinaryId,
                  isPublic: false,
                  ownerId: uid,
                  albumId,
                  uploadedAt: null,
                }) as Photo,
            ),
          );
        }),
      );
  }

  getAlbumPhotos(albumId: string): Observable<Photo[]> {
    const photosRef = collection(this.firestore, 'photos');
    const q = query(
      photosRef,
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
      orderBy('uploadedAt', 'asc'),
    );
    return this.snapshots$<Photo>(q);
  }

  getPublicPhotos(albumId: string): Observable<Photo[]> {
    const photosRef = collection(this.firestore, 'photos');
    const q = query(
      photosRef,
      where('albumId', '==', albumId),
      where('isPublic', '==', true),
      orderBy('uploadedAt', 'asc'),
    );
    return this.snapshots$<Photo>(q);
  }

  getFirstPhoto(albumId: string): Observable<Photo | null> {
    const photosRef = collection(this.firestore, 'photos');
    const q = query(
      photosRef,
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
      orderBy('uploadedAt', 'asc'),
      limit(1),
    );
    return new Observable((sub) => {
      const unsub = onSnapshot(
        q,
        (snap) =>
          sub.next(snap.empty ? null : ({ id: snap.docs[0].id, ...snap.docs[0].data() } as Photo)),
        (err) => sub.error(err),
      );
      return unsub;
    });
  }

  deletePhoto(photo: Photo): Observable<void> {
    return from(deleteDoc(doc(this.firestore, 'photos', photo.id!)));
  }

  updatePhotoFaces(photoId: string, faces: FaceTag[], faceCount: number): Observable<void> {
    return from(
      updateDoc(doc(this.firestore, 'photos', photoId), { faces, faceCount, facesProcessed: true }),
    );
  }

  /**
   * Remove all face tags for a given person from every photo in an album.
   * Called before deleting a Person document so references don't linger.
   */
  removePersonFaces(albumId: string, personId: string): Observable<void> {
    const q = query(
      collection(this.firestore, 'photos'),
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
    );
    return from(
      getDocs(q).then((snap) => {
        const writes: Promise<void>[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as Photo;
          if (data.faces?.some((f) => f.personId === personId)) {
            const newFaces = (data.faces ?? []).filter((f) => f.personId !== personId);
            writes.push(updateDoc(d.ref, { faces: newFaces }));
          }
        });
        return Promise.all(writes).then(() => {});
      }),
    );
  }

  /** Remove all face tags and reset facesProcessed on every photo in an album. */
  clearAllPhotoFaces(albumId: string): Observable<void> {
    const q = query(
      collection(this.firestore, 'photos'),
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
    );
    return from(
      getDocs(q).then((snap) => {
        const writes = snap.docs
          .filter((d) => (d.data() as Photo).faces?.length)
          .map((d) => updateDoc(d.ref, { faces: [], faceCount: 0, facesProcessed: false }));
        return Promise.all(writes).then(() => {});
      }),
    );
  }

  // ── Album categories ──────────────────────────────────────────────────────────

  /** Saves the album categories and re-derives isPublic for every photo in the album. */
  saveAlbumCategories(albumId: string, categories: AlbumCategory[]): Observable<void> {
    const q = query(
      collection(this.firestore, 'photos'),
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
    );
    return from(
      updateDoc(doc(this.firestore, 'albums', albumId), { categories })
        .then(() => getDocs(q))
        .then((snap) => {
          const updates = snap.docs
            .map((d) => {
              const data = d.data() as Photo;
              const isPublic = isShareable(data.categories ?? [], categories);
              return data.isPublic === isPublic ? null : { id: d.id, data: { isPublic } };
            })
            .filter((u) => u !== null);
          return this.commitInChunks(updates);
        }),
    );
  }

  // ── Photo categories ──────────────────────────────────────────────────────────

  setPhotoCategories(
    photoId: string,
    categoryIds: string[],
    albumCategories: AlbumCategory[],
  ): Observable<void> {
    return from(
      updateDoc(doc(this.firestore, 'photos', photoId), {
        categories: categoryIds,
        isPublic: isShareable(categoryIds, albumCategories),
      }),
    );
  }

  /** Sets categories on many photos at once. `updates` maps photoId → new category ids. */
  setManyPhotoCategories(
    updates: Map<string, string[]>,
    albumCategories: AlbumCategory[],
  ): Observable<void> {
    return from(
      this.commitInChunks(
        [...updates].map(([id, categories]) => ({
          id,
          data: { categories, isPublic: isShareable(categories, albumCategories) },
        })),
      ),
    );
  }

  /** Writes face tags for many photos at once (only the photos that changed). */
  setManyPhotoFaces(updates: { id: string; faces: FaceTag[]; faceCount: number }[]): Observable<void> {
    return from(
      this.commitInChunks(
        updates.map((u) => ({ id: u.id, data: { faces: u.faces, faceCount: u.faceCount, facesProcessed: true } })),
      ),
    );
  }

  /** Firestore batches are limited to 500 writes. */
  private async commitInChunks(updates: { id: string; data: Partial<Photo> }[]): Promise<void> {
    for (let i = 0; i < updates.length; i += 450) {
      const batch = writeBatch(this.firestore);
      updates
        .slice(i, i + 450)
        .forEach((u) => batch.update(doc(this.firestore, 'photos', u.id), u.data));
      await batch.commit();
    }
  }

  // ── Share Links ───────────────────────────────────────────────────────────────

  getShareLinks(albumId: string): Observable<ShareLink[]> {
    const q = query(
      collection(this.firestore, 'shareLinks'),
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
      orderBy('createdAt', 'desc'),
    );
    return this.snapshots$<ShareLink>(q);
  }

  createShareLink(
    albumId: string,
    mode: 'all' | 'categories',
    categoryIds: string[],
    label: string,
  ): Observable<ShareLink> {
    const token = this.generateToken();
    return from(
      addDoc(collection(this.firestore, 'shareLinks'), {
        albumId,
        ownerId: this.uid,
        token,
        mode,
        categoryIds,
        label,
        createdAt: serverTimestamp(),
      }),
    ).pipe(
      map(
        (ref) =>
          ({
            id: ref.id,
            albumId,
            ownerId: this.uid,
            token,
            mode,
            categoryIds,
            label,
            createdAt: null,
          }) as ShareLink,
      ),
    );
  }

  deleteShareLink(id: string): Observable<void> {
    return from(deleteDoc(doc(this.firestore, 'shareLinks', id)));
  }

  getShareLinkByToken(token: string): Observable<ShareLink[]> {
    const q = query(collection(this.firestore, 'shareLinks'), where('token', '==', token));
    return this.snapshots$<ShareLink>(q);
  }

  getAlbumById(albumId: string): Observable<Album | null> {
    const albumRef = doc(this.firestore, 'albums', albumId);
    return new Observable((sub) => {
      const unsub = onSnapshot(
        albumRef,
        (snap) => sub.next(snap.exists() ? ({ id: snap.id, ...snap.data() } as Album) : null),
        (err) => sub.error(err),
      );
      return unsub;
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private snapshots$<T>(q: Query): Observable<T[]> {
    return new Observable((subscriber) => {
      const unsubscribe = onSnapshot(
        q,
        (snap) => subscriber.next(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T)),
        (err) => subscriber.error(err),
      );
      return unsubscribe;
    });
  }

  private generateToken(): string {
    return (
      Math.random().toString(36).substring(2, 10) + Math.random().toString(36).substring(2, 10)
    );
  }
}
