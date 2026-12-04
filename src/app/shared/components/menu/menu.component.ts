import { Component, ElementRef, inject, input, signal } from '@angular/core';
import { IconComponent, IconName } from '../icon/icon.component';

/**
 * Button that opens a small panel below it. The panel grows away from the
 * button, so the trigger never moves. Closes on outside click, Esc, or after
 * a `.menu-item` is chosen (unless `keepOpen` — used for checkbox lists).
 */
@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [IconComponent],
  host: {
    style: 'position: relative; display: inline-flex',
    '(document:click)': 'onDocClick($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  template: `
    <button
      type="button"
      [class]="triggerClass()"
      [attr.aria-label]="ariaLabel() || null"
      [attr.title]="ariaLabel() || null"
      aria-haspopup="true"
      [attr.aria-expanded]="open()"
      (click)="open.set(!open())"
    >
      @if (icon()) {
        <app-icon [name]="icon()!" />
      }
      @if (label()) {
        <span [class.btn__label--wide]="collapse()">{{ label() }}</span>
      }
      <ng-content select="[menu-badge]" />
      @if (caret()) {
        <app-icon name="chevron-down" />
      }
    </button>
    @if (open()) {
      <div class="menu-panel" [class.menu-panel--left]="align() === 'left'" (click)="onPanelClick($event)">
        <ng-content />
      </div>
    }
  `,
})
export class MenuComponent {
  label = input<string>('');
  icon = input<IconName | null>(null);
  ariaLabel = input<string>('');
  triggerClass = input<string>('btn');
  align = input<'left' | 'right'>('right');
  caret = input(false);
  keepOpen = input(false);
  /** Hide the label on narrow screens (icon stays). */
  collapse = input(false);

  open = signal(false);
  private host = inject(ElementRef<HTMLElement>);

  onDocClick(event: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  onPanelClick(event: MouseEvent) {
    if (!this.keepOpen() && (event.target as HTMLElement).closest('.menu-item')) this.open.set(false);
  }
}
