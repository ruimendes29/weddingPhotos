import { Component, computed, input, signal } from '@angular/core';

/**
 * Lightbox photo inside a fixed-size stage, so the surrounding UI never jumps
 * while a photo loads. A shimmer skeleton is shown until the image arrives.
 */
@Component({
  selector: 'app-lightbox-image',
  standalone: true,
  template: `
    @if (!loaded()) {
      <div class="lb-skeleton"></div>
    }
    <img
      [src]="src()"
      [alt]="alt()"
      [class.loaded]="loaded()"
      draggable="false"
      (load)="onLoad($event)"
      (error)="onLoad($event)"
      (click)="$event.stopPropagation()"
    />
  `,
  styleUrl: './lightbox-image.component.scss',
})
export class LightboxImageComponent {
  src = input.required<string>();
  alt = input<string>('');

  // Keyed by URL so switching photos resets to the skeleton without an effect.
  private loadedSrc = signal<string | null>(null);
  loaded = computed(() => this.loadedSrc() === this.src());

  onLoad(event: Event) {
    // Ignore a late load event from the previous photo.
    if ((event.target as HTMLImageElement).getAttribute('src') === this.src()) {
      this.loadedSrc.set(this.src());
    }
  }
}
