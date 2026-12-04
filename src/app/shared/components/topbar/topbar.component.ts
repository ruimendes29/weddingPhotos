import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { IconComponent } from '../icon/icon.component';
import { MenuComponent } from '../menu/menu.component';

/**
 * Header of every signed-in page: back link (or wordmark), title, the page's
 * own actions, and the account avatar at the far right.
 */
@Component({
  selector: 'app-topbar',
  standalone: true,
  imports: [RouterLink, IconComponent, MenuComponent],
  template: `
    <header class="topbar">
      @if (back()) {
        <a class="btn btn--quiet btn--icon" [routerLink]="back()" aria-label="Voltar" title="Voltar">
          <app-icon name="arrow-left" />
        </a>
      } @else {
        <a class="wordmark" routerLink="/dashboard">PhotoSwipe</a>
      }
      <h1 class="topbar__title">{{ heading() }}</h1>
      <div class="topbar__actions">
        <ng-content />
        <app-menu triggerClass="avatar" [label]="initial()" [ariaLabel]="'Conta ' + email()">
          <p class="menu-note">{{ email() }}</p>
          <button type="button" class="menu-item" (click)="logout()">
            <app-icon name="log-out" /> Terminar sessão
          </button>
        </app-menu>
      </div>
    </header>
  `,
})
export class TopbarComponent {
  heading = input<string>('');
  back = input<string | null>(null);

  private auth = inject(AuthService);
  private router = inject(Router);
  email = computed(() => this.auth.currentUser()?.email ?? '');
  initial = computed(() => (this.email()[0] ?? '?').toUpperCase());

  logout() {
    this.auth.logout().subscribe(() => this.router.navigate(['/login']));
  }
}
