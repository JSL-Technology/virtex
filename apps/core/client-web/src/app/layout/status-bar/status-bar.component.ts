import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, Building2, CalendarCheck, CalendarX, Coins, Wifi, WifiOff, LoaderCircle, TriangleAlert } from 'lucide-angular';
import { AuthService } from '../../core/services/auth';
import { StatusBarService } from './status-bar.service';
import { JobsPanelService } from '../../core/jobs/jobs-panel.service';

/**
 * The state of the world, always visible.
 *
 * ## Why this earns a permanent strip
 *
 * The most common frustration in an ERP is attempting work the system will reject using a fact it
 * already had. Someone who can see "period 2026-08 closed" does not try to post into August; today
 * they find out by filling in a form and pressing a button.
 *
 * It shows what changes the answer to "can I do this right now": the company being acted for, the
 * accounting period and whether it is open, the base currency, and the connection. None of it is
 * decoration — each line is a precondition of ordinary work, surfaced before the work rather than
 * after it fails.
 */
@Component({
  selector: 'app-status-bar',
  standalone: true,
  imports: [CommonModule, TranslateModule, LucideAngularModule, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './status-bar.component.html',
  styleUrls: ['./status-bar.component.scss'],
})
export class StatusBarComponent {
  private readonly auth = inject(AuthService);
  private readonly status = inject(StatusBarService);

  private readonly jobsPanel = inject(JobsPanelService);

  protected readonly JobsIcon = LoaderCircle;
  protected readonly JobFailedIcon = TriangleAlert;

  /**
   * Cuántos trabajos siguen en marcha y cuántos fallaron.
   *
   * En la barra de estado y no en una pantalla propia porque la pregunta que responden —«¿terminó
   * lo que lancé?»— se hace mientras se está haciendo otra cosa. Obligar a abrir una página para
   * saberlo es garantizar que nadie lo mire.
   */
  protected readonly jobsRunning = computed(() => this.jobsPanel.running().length);
  protected readonly jobsFailed = computed(() => this.jobsPanel.failed().length);

  protected readonly CompanyIcon = Building2;
  protected readonly OpenIcon = CalendarCheck;
  protected readonly ClosedIcon = CalendarX;
  protected readonly CurrencyIcon = Coins;
  protected readonly OnlineIcon = Wifi;
  protected readonly OfflineIcon = WifiOff;

  protected readonly organization = computed(() => this.auth.currentUser()?.organization ?? null);
  protected readonly period = this.status.period;

  protected readonly periodOpen = computed(() => this.period()?.status === 'OPEN');

  constructor() {
    // The shell stays when the company changes; what it says of its books does not. Which company,
    // and not the session's copy of it: that one is renewed all day.
    const company = computed(() => this.organization()?.id);
    effect(() => {
      company();
      untracked(() => this.status.refresh());
    });
  }

  /** Its first day, for the view to write the month as the reader does. */
  protected readonly periodStart = computed(() => this.period()?.startDate?.slice(0, 10) ?? null);

  /**
   * The connection, live.
   *
   * `navigator.onLine` read inside a `computed` never changes — it is not a signal, so nothing tells
   * the view to re-evaluate it, and the indicator froze at whatever it was on first paint. It is a
   * writable signal fed by the browser's `online`/`offline` events instead, so losing the network
   * actually shows.
   */
  protected readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine);

  @HostListener('window:online')
  protected onOnline(): void {
    this.online.set(true);
  }

  @HostListener('window:offline')
  protected onOffline(): void {
    this.online.set(false);
  }
}
