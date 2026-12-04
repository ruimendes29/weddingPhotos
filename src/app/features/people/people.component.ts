import { Component, inject, signal, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { take } from 'rxjs/operators';
import { PersonService, Person } from '../../core/services/person.service';
import { PhotoService, Photo } from '../../core/services/photo.service';
import { FaceRecognitionService } from '../../core/services/face-recognition.service';
import { TopbarComponent } from '../../shared/components/topbar/topbar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'app-people',
  standalone: true,
  imports: [FormsModule, TopbarComponent, IconComponent],
  templateUrl: './people.component.html',
  styleUrl: './people.component.scss',
})
export class PeopleComponent implements OnInit {
  private personService = inject(PersonService);
  private photoService = inject(PhotoService);
  private faceService = inject(FaceRecognitionService);
  private route = inject(ActivatedRoute);

  albumId = '';
  persons = signal<Person[]>([]);
  albumPhotos = signal<Photo[]>([]);
  loading = signal(true);

  // Add person form
  newPersonName = '';
  addingPerson = signal(false);

  // Models state
  modelsLoading = signal(false);
  modelsReady = signal(false);

  // Batch processing state
  processing = signal(false);
  processTotal = signal(0);
  processDone = signal(0);
  processErrors = signal(0);

  // Per-person reference photo upload state
  uploadingFor = signal<string | null>(null);
  uploadError = signal<string | null>(null);

  ngOnInit() {
    this.albumId = this.route.snapshot.paramMap.get('albumId')!;
    this.personService.getPersonsByAlbum(this.albumId).subscribe((persons) => {
      this.persons.set(persons);
      this.loading.set(false);
    });
    this.photoService.getAlbumPhotos(this.albumId).subscribe((photos) => {
      this.albumPhotos.set(photos);
    });
    this.preloadModels();
  }

  private async preloadModels(): Promise<void> {
    this.modelsLoading.set(true);
    try {
      await this.faceService.loadModels();
      this.modelsReady.set(true);
    } catch {
      // Models will be loaded on first use if preload fails
    } finally {
      this.modelsLoading.set(false);
    }
  }

  async addPerson() {
    const name = this.newPersonName.trim();
    if (!name) return;
    this.addingPerson.set(true);
    this.personService.addPerson(name, this.albumId).subscribe({
      next: () => {
        this.newPersonName = '';
        this.addingPerson.set(false);
      },
      error: () => this.addingPerson.set(false),
    });
  }

  deletePerson(person: Person) {
    if (!confirm(`Apagar ${person.name} e as caras de referência? As etiquetas desta pessoa saem de todas as fotos.`)) return;
    // Strip this person's face tags from all album photos before deleting.
    this.photoService.removePersonFaces(this.albumId, person.id!).subscribe(() => {
      this.personService.deletePerson(person.id!).subscribe();
    });
  }

  triggerReferenceUpload(personId: string) {
    const input = document.getElementById(`ref-input-${personId}`) as HTMLInputElement;
    input?.click();
  }

  async onReferenceFiles(event: Event, person: Person) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;

    this.uploadingFor.set(person.id!);
    this.uploadError.set(null);

    let successCount = 0;
    for (const file of files) {
      const objectUrl = URL.createObjectURL(file);
      try {
        const descriptor = await this.faceService.extractDescriptor(objectUrl);
        if (!descriptor) {
          this.uploadError.set(`Não foi encontrada nenhuma cara em ${file.name}. A foto foi ignorada.`);
          continue;
        }
        await this.personService.addDescriptor(person.id!, descriptor, file.name).toPromise();
        successCount++;
      } catch {
        this.uploadError.set(`Não foi possível analisar ${file.name}.`);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }

    this.uploadingFor.set(null);
    if (successCount === 0 && !this.uploadError()) {
      this.uploadError.set('Não foi encontrada nenhuma cara nas fotos escolhidas.');
    }
    // Reset input so the same file can be re-selected
    input.value = '';
  }

  async processAllPhotos() {
    const persons = this.persons();
    if (persons.every((p) => p.descriptors.length === 0)) {
      alert('Junta pelo menos uma foto de referência a uma pessoa antes de procurar caras.');
      return;
    }

    this.processing.set(true);
    this.processDone.set(0);
    this.processErrors.set(0);

    this.photoService
      .getAlbumPhotos(this.albumId)
      .pipe(take(1))
      .subscribe(async (photos) => {
        const unprocessed = photos.filter((p) => !p.facesProcessed);
        this.processTotal.set(unprocessed.length);

        if (unprocessed.length === 0) {
          this.processing.set(false);
          alert('Todas as fotos já foram analisadas. Usa "Analisar todas outra vez" para as voltar a comparar com a lista atual de pessoas.');
          return;
        }

        for (const photo of unprocessed) {
          try {
            const result = await this.faceService.processPhoto(photo.url, persons);
            await this.photoService
              .updatePhotoFaces(photo.id!, result.faces, result.faceCount)
              .toPromise();
            this.processDone.update((v) => v + 1);
          } catch {
            this.processErrors.update((v) => v + 1);
            this.processDone.update((v) => v + 1);
          }
        }

        this.processing.set(false);
      });
  }

  reprocessAllPhotos() {
    const persons = this.persons();
    if (persons.every((p) => p.descriptors.length === 0)) {
      alert('Junta pelo menos uma foto de referência a uma pessoa antes de procurar caras.');
      return;
    }
    this.processing.set(true);
    this.processDone.set(0);
    this.processErrors.set(0);

    this.photoService
      .getAlbumPhotos(this.albumId)
      .pipe(take(1))
      .subscribe(async (photos) => {
        this.processTotal.set(photos.length);

        for (const photo of photos) {
          try {
            const result = await this.faceService.processPhoto(photo.url, persons);
            await this.photoService
              .updatePhotoFaces(photo.id!, result.faces, result.faceCount)
              .toPromise();
            this.processDone.update((v) => v + 1);
          } catch {
            this.processErrors.update((v) => v + 1);
            this.processDone.update((v) => v + 1);
          }
        }

        this.processing.set(false);
      });
  }

  /** Photos in this album where the person has been identified. */
  personPhotos(personId: string): Photo[] {
    return this.albumPhotos()
      .filter((p) => p.faces?.some((f) => f.personId === personId))
      .slice(0, 5);
  }

  personPhotoCount(personId: string): number {
    return this.albumPhotos().filter((p) => p.faces?.some((f) => f.personId === personId)).length;
  }

  /** Return a Cloudinary URL cropped & resized to a square face thumbnail. */
  thumbnailUrl(photoUrl: string): string {
    // Insert c_fill,w_120,h_120,g_face after /upload/
    return photoUrl.replace('/upload/', '/upload/c_fill,w_120,h_120,g_face/');
  }
}
