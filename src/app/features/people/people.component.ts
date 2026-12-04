import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PersonService, Person } from '../../core/services/person.service';
import { PhotoService, Photo, Album } from '../../core/services/photo.service';
import {
  FaceRecognitionService,
  FaceScan,
  SAME_PERSON,
} from '../../core/services/face-recognition.service';
import { bestMatch } from '../../core/faces/face-math';
import { TopbarComponent } from '../../shared/components/topbar/topbar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';

interface FaceRef {
  key: string;
  photoId: string;
  thumb: string;
  emb: Float32Array;
}

interface FaceGroup {
  id: string;
  faces: FaceRef[];
  photoCount: number;
}

const GROUP_PAGE = 12;

@Component({
  selector: 'app-people',
  standalone: true,
  imports: [FormsModule, TopbarComponent, IconComponent],
  templateUrl: './people.component.html',
  styleUrl: './people.component.scss',
})
export class PeopleComponent {
  private personService = inject(PersonService);
  private photoService = inject(PhotoService);
  private faces = inject(FaceRecognitionService);
  private destroyRef = inject(DestroyRef);

  albumId = inject(ActivatedRoute).snapshot.paramMap.get('albumId')!;
  album = signal<Album | null>(null);
  persons = signal<Person[]>([]);
  photos = signal<Photo[]>([]);
  loading = signal(true);
  scans = signal<FaceScan[]>([]);

  groups = signal<FaceGroup[]>([]);
  grouping = signal(false);
  groupLimit = signal(GROUP_PAGE);
  ignored = signal<Set<string>>(new Set());
  names: Record<string, string> = {};
  savingGroup = signal<string | null>(null);
  tagging = signal(false);
  message = signal<string | null>(null);

  progress = computed(() => {
    const p = this.faces.progress();
    return p?.albumId === this.albumId ? p : null;
  });
  scanning = computed(() => !!this.progress()?.running);
  scannedCount = computed(() => this.scans().length);
  faceCount = computed(() => this.scans().reduce((n, s) => n + s.faces.length, 0));
  visibleGroups = computed(() =>
    this.groups()
      .filter((g) => !this.ignored().has(g.id))
      .slice(0, this.groupLimit()),
  );
  hiddenGroupCount = computed(
    () => this.groups().filter((g) => !this.ignored().has(g.id)).length - this.visibleGroups().length,
  );

  constructor() {
    this.photoService
      .getAlbumById(this.albumId)
      .pipe(takeUntilDestroyed())
      .subscribe((a) => this.album.set(a));
    this.photoService
      .getAlbumPhotos(this.albumId)
      .pipe(takeUntilDestroyed())
      .subscribe((p) => {
        this.photos.set(p);
        this.loading.set(false);
      });
    this.personService
      .getPersonsByAlbum(this.albumId)
      .pipe(takeUntilDestroyed())
      .subscribe((p) => this.persons.set(p));

    this.reloadScans();
    // Refresh the groups whenever a scan run ends.
    let wasRunning = false;
    effect(() => {
      const running = this.scanning();
      if (wasRunning && !running) untracked(() => this.reloadScans());
      wasRunning = running;
    });
  }

  async reloadScans() {
    this.scans.set(await this.faces.getAlbumScans(this.albumId));
    await this.regroup();
  }

  // ── Scanning ───────────────────────────────────────────────────────────────

  startScan() {
    this.message.set(null);
    this.faces.scanAlbum(this.albumId, this.photos());
  }

  stopScan() {
    this.faces.stopScan();
  }

  // ── Groups of unnamed faces ────────────────────────────────────────────────

  /** Faces that match nobody yet, grouped by likeness (in the worker). */
  private async regroup() {
    const candidates = this.persons()
      .filter((p) => p.samples.length)
      .map((p) => ({ id: p.id!, samples: p.samples }));
    const unknown: FaceRef[] = [];
    for (const scan of this.scans()) {
      scan.faces.forEach((f, i) => {
        const m = bestMatch(f.emb, candidates);
        if (!m || m.similarity < SAME_PERSON) {
          unknown.push({ key: `${scan.photoId}#${i}`, photoId: scan.photoId, thumb: f.thumb, emb: f.emb });
        }
      });
    }
    if (!unknown.length) {
      this.groups.set([]);
      return;
    }
    this.grouping.set(true);
    try {
      const byKey = new Map(unknown.map((f) => [f.key, f]));
      const clusters = await this.faces.cluster(unknown.map(({ key, emb }) => ({ key, emb })));
      this.groups.set(
        clusters
          .filter((keys) => keys.length >= 2)
          .map((keys) => {
            const faces = keys.map((k) => byKey.get(k)!);
            return { id: keys[0], faces, photoCount: new Set(faces.map((f) => f.photoId)).size };
          }),
      );
    } finally {
      this.grouping.set(false);
    }
  }

  ignoreGroup(group: FaceGroup) {
    this.ignored.update((s) => new Set(s).add(group.id));
  }

  async nameGroup(group: FaceGroup) {
    const name = (this.names[group.id] ?? '').trim();
    if (!name || this.savingGroup()) return;
    this.savingGroup.set(group.id);
    this.message.set(null);
    try {
      let person = this.persons().find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (!person) person = await firstValueFrom(this.personService.addPerson(name, this.albumId));
      // A handful of samples from across the group is enough to recognise the person.
      const step = Math.max(1, Math.floor(group.faces.length / 8));
      const samples = group.faces.filter((_, i) => i % step === 0).slice(0, 8).map((f) => f.emb);
      await firstValueFrom(this.personService.addSamples(person.id!, samples));
      const updated = { ...person, samples: [...person.samples, ...samples] };
      const persons = [...this.persons().filter((p) => p.id !== person!.id), updated];
      this.persons.set(persons);
      const changed = await this.faces.tagAlbum(this.albumId, this.photos(), persons);
      delete this.names[group.id];
      this.message.set(`${name} ficou marcado em ${changed} ${changed === 1 ? 'foto' : 'fotos'}.`);
      await this.regroup();
    } catch (err) {
      console.error('[people] nameGroup failed', err);
      this.message.set('Não foi possível guardar este nome. Tenta outra vez.');
    } finally {
      this.savingGroup.set(null);
    }
  }

  // ── People ─────────────────────────────────────────────────────────────────

  async retag() {
    this.tagging.set(true);
    this.message.set(null);
    try {
      const changed = await this.faces.tagAlbum(this.albumId, this.photos(), this.persons());
      this.message.set(
        changed ? `${changed} ${changed === 1 ? 'foto atualizada' : 'fotos atualizadas'}.` : 'As etiquetas já estavam em dia.',
      );
    } finally {
      this.tagging.set(false);
    }
  }

  deletePerson(person: Person) {
    if (!confirm(`Apagar ${person.name}? As etiquetas desta pessoa saem de todas as fotos.`)) return;
    this.photoService.removePersonFaces(this.albumId, person.id!).subscribe(() => {
      this.personService.deletePerson(person.id!).subscribe(() => this.regroup());
    });
  }

  photoCount(personId: string): number {
    return this.photos().filter((p) => p.faces?.some((f) => f.personId === personId)).length;
  }

  /** Up to four face crops per person, from this browser's scans (three samples each keeps it cheap). */
  personFaces = computed(() => {
    const persons = this.persons().filter((p) => p.samples.length);
    const candidates = persons.map((p) => ({ id: p.id!, samples: p.samples.slice(-3) }));
    const out = new Map<string, { thumb: string; sim: number }[]>();
    for (const scan of this.scans()) {
      for (const f of scan.faces) {
        const m = bestMatch(f.emb, candidates);
        if (!m || m.similarity < SAME_PERSON) continue;
        const list = out.get(m.id) ?? [];
        list.push({ thumb: f.thumb, sim: m.similarity });
        out.set(m.id, list);
      }
    }
    const thumbs = new Map<string, string[]>();
    out.forEach((list, id) => thumbs.set(id, list.sort((a, b) => b.sim - a.sim).slice(0, 4).map((x) => x.thumb)));
    return thumbs;
  });

  enableRecognition() {
    this.photoService.toggleAlbumFaceRecognition(this.albumId, false).subscribe();
  }
}
