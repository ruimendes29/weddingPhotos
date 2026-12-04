import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, IconComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private authService = inject(AuthService);
  private router = inject(Router);

  email = '';
  password = '';
  mode = signal<'login' | 'register'>('login');
  loading = signal(false);
  error = signal('');
  showPassword = signal(false);
  info = signal('');

  setMode(mode: 'login' | 'register') {
    this.mode.set(mode);
    this.error.set('');
    this.info.set('');
  }

  togglePassword() {
    this.showPassword.update((v) => !v);
  }

  forgotPassword() {
    this.error.set('');
    this.info.set('');
    if (!this.email) {
      this.error.set('Escreve o teu email e volta a carregar em «Esqueci-me da palavra-passe».');
      return;
    }
    this.loading.set(true);
    this.authService.resetPassword(this.email).subscribe({
      next: () => {
        this.loading.set(false);
        this.info.set('Enviámos um link para repor a palavra-passe. Vê o teu email.');
      },
      error: (e: any) => {
        this.loading.set(false);
        this.error.set(this.friendlyError(e.code));
      },
    });
  }

  submit() {
    this.error.set('');
    this.info.set('');
    this.loading.set(true);
    const action =
      this.mode() === 'login'
        ? this.authService.login(this.email, this.password)
        : this.authService.register(this.email, this.password);

    action.subscribe({
      next: () => this.router.navigate(['/dashboard']),
      error: (e: any) => {
        this.error.set(this.friendlyError(e.code));
        this.loading.set(false);
      },
    });
  }

  private friendlyError(code: string): string {
    const map: Record<string, string> = {
      'auth/user-not-found': 'Não há nenhuma conta com esse email.',
      'auth/wrong-password': 'Palavra-passe errada.',
      'auth/email-already-in-use': 'Esse email já tem conta. Entra em vez de criar.',
      'auth/weak-password': 'A palavra-passe precisa de pelo menos 6 caracteres.',
      'auth/invalid-email': 'Esse email não é válido.',
      'auth/invalid-credential': 'Email ou palavra-passe errados.',
    };
    return map[code] ?? 'Não foi possível entrar. Tenta outra vez.';
  }
}
