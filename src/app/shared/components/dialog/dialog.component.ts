import { Component, ElementRef, effect, input, output, viewChild } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

/**
 * Native modal <dialog>: focus trap, Esc to close and a real backdrop for free.
 * Render it with @if; it opens itself and emits `closed` on Esc, ✕ or backdrop.
 * Put the footer buttons in an element with the `dialog-foot` attribute.
 */
@Component({
  selector: 'app-dialog',
  standalone: true,
  imports: [IconComponent],
  template: `
    <dialog
      #dlg
      class="dialog"
      [class]="extraClass()"
      [attr.aria-labelledby]="titleId"
      (close)="closed.emit()"
      (click)="onBackdrop($event)"
    >
      <div class="dialog__head">
        <h2 [id]="titleId">{{ heading() }}</h2>
        <button type="button" class="btn btn--quiet btn--icon" [attr.aria-label]="closeLabel()" (click)="dlg.close()">
          <app-icon name="x" />
        </button>
      </div>
      <div class="dialog__body"><ng-content /></div>
      <ng-content select="[dialog-foot]" />
    </dialog>
  `,
})
export class DialogComponent {
  heading = input.required<string>();
  extraClass = input<string>('');
  closeLabel = input('Fechar');
  closed = output<void>();

  private static seq = 0;
  titleId = `dlg-title-${++DialogComponent.seq}`;
  private dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  constructor() {
    effect(() => {
      const el = this.dlg().nativeElement;
      if (!el.open) el.showModal();
    });
  }

  close() {
    this.dlg().nativeElement.close();
  }

  // A click whose target is the <dialog> itself landed on the backdrop.
  onBackdrop(event: MouseEvent) {
    if (event.target === this.dlg().nativeElement) this.close();
  }
}
