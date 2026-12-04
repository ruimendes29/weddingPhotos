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

export interface Person {
  id?: string;
  name: string;
  albumId: string;
  ownerId: string;
  descriptors: number[][];
  referencePhotoUrls: string[];
  createdAt: any;
}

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
          ...p,
          // Descriptors are stored as JSON strings to avoid Firestore's
          // nested-array restriction; parse them back to number[][].
          descriptors: (p.descriptors ?? []).map((d: string | number[]) =>
            typeof d === 'string' ? JSON.parse(d) : d
          ),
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
        descriptors: [],
        referencePhotoUrls: [],
        createdAt: serverTimestamp(),
      })
    ).pipe(
      map((ref) => ({
        id: ref.id,
        name,
        albumId,
        ownerId: uid,
        descriptors: [],
        referencePhotoUrls: [],
        createdAt: null,
      } as Person))
    );
  }

  deletePerson(personId: string): Observable<void> {
    return from(deleteDoc(doc(this.firestore, 'persons', personId)));
  }

  addDescriptor(personId: string, descriptor: number[], referencePhotoUrl: string): Observable<void> {
    const docRef = doc(this.firestore, 'persons', personId);
    // Serialize the descriptor as a JSON string — Firestore forbids nested arrays.
    const serialized = JSON.stringify(descriptor);
    return from(
      getDoc(docRef).then((snap) => {
        const data = snap.data() as any;
        const descriptors = [...(data.descriptors ?? []), serialized];
        const referencePhotoUrls = [...(data.referencePhotoUrls ?? []), referencePhotoUrl];
        return updateDoc(docRef, { descriptors, referencePhotoUrls });
      })
    );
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
