import type { WorkerScan } from './face-protocol';

/** Bump when detection or embedding changes: older scans are then redone. */
export const SCAN_VERSION = 1;

export interface FaceScan extends WorkerScan {
  photoId: string;
  albumId: string;
  v: number;
}

// Face vectors are biometric data and cheap to recompute, so they stay in this
// browser (IndexedDB) instead of Firestore. Only the person tags are shared.
const DB = 'photoswipe-faces';
const STORE = 'scans';

let dbPromise: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'photoId' });
      store.createIndex('albumId', 'albumId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getScan(photoId: string): Promise<FaceScan | undefined> {
  const db = await open();
  const scan: FaceScan | undefined = await done(db.transaction(STORE).objectStore(STORE).get(photoId));
  return scan?.v === SCAN_VERSION ? scan : undefined;
}

export async function getAlbumScans(albumId: string): Promise<FaceScan[]> {
  const db = await open();
  const all: FaceScan[] = await done(db.transaction(STORE).objectStore(STORE).index('albumId').getAll(albumId));
  return all.filter((s) => s.v === SCAN_VERSION);
}

export async function putScan(scan: FaceScan): Promise<void> {
  const db = await open();
  await done(db.transaction(STORE, 'readwrite').objectStore(STORE).put(scan));
}

export async function deleteScan(photoId: string): Promise<void> {
  const db = await open();
  await done(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(photoId));
}
