import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  {
    path: '',
    redirectTo: 'dashboard',
    pathMatch: 'full',
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
    canActivate: [authGuard],
  },
  {
    path: 'upload/:albumId',
    loadComponent: () =>
      import('./features/upload/upload.component').then((m) => m.UploadComponent),
    canActivate: [authGuard],
  },
  {
    path: 'swipe/:albumId',
    loadComponent: () =>
      import('./features/swipe/swipe.component').then((m) => m.SwipeComponent),
    canActivate: [authGuard],
  },
  {
    path: 'album/:albumId',
    loadComponent: () =>
      import('./features/album-detail/album-detail.component').then((m) => m.AlbumDetailComponent),
    canActivate: [authGuard],
  },
  {
    path: 'people/:albumId',
    loadComponent: () =>
      import('./features/people/people.component').then((m) => m.PeopleComponent),
    canActivate: [authGuard],
  },
  {
    path: 'gallery/:token',
    loadComponent: () =>
      import('./features/gallery/gallery.component').then((m) => m.GalleryComponent),
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
