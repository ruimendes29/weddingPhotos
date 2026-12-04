import { Injectable, inject } from '@angular/core';
import {
  Firestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  query,
  where,
  orderBy,
  updateDoc,
  serverTimestamp,
  onSnapshot,
  Query,
} from '@angular/fire/firestore';
import { Auth } from '@angular/fire/auth';
import { Observable, from } from 'rxjs';
import { map } from 'rxjs/operators';
import { decodeEmbedding, encodeEmbedding } from '../faces/face-math';

export interface Person {
  id?: string;
  name: string;
  albumId: string;
  ownerId: string;
  /** SFace embeddings of faces confirmed as this person. */
  samples: Float32Array[];
  createdAt: any;
}

/** Older samples are dropped beyond this; matching uses the best single sample. */
const MAX_SAMPLES = 40;

@Injectable({ providedIn: 'root' })
export class PersonService {
  private firestore = inject(Firestore);
  private auth = inject(Auth);

  private get uid(): string {
    return this.auth.currentUser!.uid;
  }

  getPersonsByAlbum(albumId: string): Observable<Person[]> {
    const q = query(
      collection(this.firestore, 'persons'),
      where('albumId', '==', albumId),
      where('ownerId', '==', this.uid),
      orderBy('createdAt', 'asc')
    );
    return this.snapshots$<any>(q).pipe(
      map((persons) =>
        persons.map((p: any) => ({
          id: p.id,
          name: p.name,
          albumId: p.albumId,
          ownerId: p.ownerId,
          createdAt: p.createdAt,
          // Base64 Float32 strings: Firestore forbids nested arrays. The old
          // face-api `descriptors` field is a different model and is ignored.
          samples: (p.sfaceSamples ?? []).map(decodeEmbedding),
        }) as Person)
      )
    );
  }

  addPerson(name: string, albumId: string): Observable<Person> {
    const uid = this.uid;
    return from(
      addDoc(collection(this.firestore, 'persons'), {
        name,
        albumId,
        ownerId: uid,
        sfaceSamples: [],
        createdAt: serverTimestamp(),
      })
    ).pipe(
      map((ref) => ({
        id: ref.id,
        name,
        albumId,
        ownerId: uid,
        samples: [],
        createdAt: null,
      } as Person))
    );
  }

  deletePerson(personId: string): Observable<void> {
    return from(deleteDoc(doc(this.firestore, 'persons', personId)));
  }

  addSamples(personId: string, embeddings: Float32Array[]): Observable<void> {
    const docRef = doc(this.firestore, 'persons', personId);
    return from(
      getDoc(docRef).then((snap) => {
        const data = snap.data() as any;
        const sfaceSamples = [...(data?.sfaceSamples ?? []), ...embeddings.map(encodeEmbedding)].slice(-MAX_SAMPLES);
        return updateDoc(docRef, { sfaceSamples });
      })
    );
  }

  /** Drops a sample that was saved for the wrong person (renamed or not a face). */
  removeSample(personId: string, embedding: Float32Array): Observable<void> {
    const docRef = doc(this.firestore, 'persons', personId);
    const encoded = encodeEmbedding(embedding);
    return from(
      getDoc(docRef).then((snap) => {
        const samples: string[] = (snap.data() as any)?.sfaceSamples ?? [];
        if (samples.includes(encoded)) {
          return updateDoc(docRef, { sfaceSamples: samples.filter((s) => s !== encoded) });
        }
        return undefined;
      })
    );
  }

  rename(personId: string, name: string): Observable<void> {
    return from(updateDoc(doc(this.firestore, 'persons', personId), { name }));
  }

  private snapshots$<T>(q: Query): Observable<T[]> {
    return new Observable((sub) => {
      const unsub = onSnapshot(
        q,
        (snap) => sub.next(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T)),
        (err) => sub.error(err)
      );
      return unsub;
    });
  }
}
