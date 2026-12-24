import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';

export const APP_ROUTES: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./pages/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/terminal/terminal.component').then(
        (m) => m.TerminalComponent,
      ),
  },
  // The customer's screen (V6): no sign-in, no server — it shows what this device's till publishes.
  {
    path: 'display',
    loadComponent: () =>
      import('./pages/display/customer-display.component').then((m) => m.CustomerDisplayComponent),
  },
  { path: '**', redirectTo: '' },
];
