import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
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

  togglePassword() {
    this.showPassword.update((v) => !v);
  }

  forgotPassword() {
    this.error.set('');
    this.info.set('');
    if (!this.email) {
      this.error.set('Enter your email above, then tap “Forgot password?” again.');
      return;
    }
    this.loading.set(true);
    this.authService.resetPassword(this.email).subscribe({
      next: () => {
        this.loading.set(false);
        this.info.set('Password reset link sent. Check your email inbox.');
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
      'auth/user-not-found': 'No account found with that email.',
      'auth/wrong-password': 'Incorrect password.',
      'auth/email-already-in-use': 'That email is already registered.',
      'auth/weak-password': 'Password must be at least 6 characters.',
      'auth/invalid-email': 'Please enter a valid email address.',
      'auth/invalid-credential': 'Invalid email or password.',
    };
    return map[code] ?? 'Something went wrong. Please try again.';
  }
}
