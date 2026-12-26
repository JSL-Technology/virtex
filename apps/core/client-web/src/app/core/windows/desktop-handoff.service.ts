import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../services/auth';
import { DesktopWindowService } from './desktop-window.service';

export type HandoffStatus = 'idle' | 'waiting' | 'approved' | 'expired' | 'error';

/**
 * Drives the desktop → system-browser passkey sign-in (see `DesktopAuthService` on the server).
 *
 * Electron has no platform authenticator, so the ceremony runs in the real browser; this mints the
 * PKCE verifier, opens the browser, and polls until the browser approves — at which point the server
 * sets this desktop's session cookies and the user is signed in here. State is exposed as signals so
 * the login screen can show the user code to confirm and a waiting indicator.
 */
@Injectable({ providedIn: 'root' })
export class DesktopHandoffService {
  private readonly auth = inject(AuthService);
  private readonly desktop = inject(DesktopWindowService);
  private readonly router = inject(Router);

  readonly status = signal<HandoffStatus>('idle');
  readonly userCode = signal<string | null>(null);

  private token = 0;

  /** Begin a browser-handoff sign-in. Safe to call only in the desktop shell. */
  async signInWithBrowser(): Promise<void> {
    const run = ++this.token;
    this.status.set('waiting');
    this.userCode.set(null);

    const codeVerifier = randomVerifier();
    const codeChallenge = await challengeOf(codeVerifier);

    let handoffId: string;
    let expiresInMs: number;
    try {
      const started = await firstValueFrom(this.auth.startDesktopHandoff(codeChallenge));
      handoffId = started.handoffId;
      expiresInMs = started.expiresInMs;
      this.userCode.set(started.userCode);
    } catch {
      if (run === this.token) this.status.set('error');
      return;
    }

    const url = `${location.origin}/desktop-auth?h=${encodeURIComponent(handoffId)}`;
    const opened = await this.desktop.openSignIn(url);
    if (!opened) {
      // The shell refused (not desktop, or the URL was rejected). Fall back to the in-browser tab so
      // the user is never stuck — a normal browser tab still runs the ceremony.
      try { window.open(url, '_blank', 'noopener'); } catch { /* ignore */ }
    }

    const deadline = Date.now() + expiresInMs;
    while (run === this.token && Date.now() < deadline) {
      await delay(2000);
      if (run !== this.token) return;
      try {
        const result = await firstValueFrom(this.auth.exchangeDesktopHandoff(handoffId, codeVerifier));
        if (result === 'approved') {
          this.status.set('approved');
          await this.router.navigateByUrl('/');
          return;
        }
      } catch {
        if (run === this.token) this.status.set('error');
        return;
      }
    }
    if (run === this.token) this.status.set('expired');
  }

  /** Abandon the current handoff (the user closed the waiting panel). */
  cancel(): void {
    this.token++;
    this.status.set('idle');
    this.userCode.set(null);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A high-entropy PKCE verifier: 32 random bytes as base64url (43 chars). */
function randomVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** The S256 challenge for a verifier: base64url(SHA-256(verifier)). */
async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
