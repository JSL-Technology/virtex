import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { StatusBarComponent } from './status-bar.component';
import { StatusBarService, CurrentPeriod } from './status-bar.service';
import { AuthService } from '../../core/services/auth';
import type { OrganizationContract } from '@virtex/shared/types';

/**
 * The bar says whether work will be accepted, before the work.
 *
 * Its whole reason to occupy permanent screen space is that a closed period, a missing company or a
 * dropped connection are facts the system already holds and today only reveals by rejecting a form
 * that somebody has already filled in.
 */
describe('StatusBarComponent', () => {
  let fixture: ComponentFixture<StatusBarComponent>;

  // Typed as the API's own contract. It used to be `unknown`, and invented the field the template
  // read — `baseCurrency` — so the test passed while the bar never showed a currency (V-23).
  const company: Partial<OrganizationContract> = { legalName: 'Nortex Comercial', currency: 'DOP' };

  async function render(period: CurrentPeriod | null, organization: Partial<OrganizationContract> | null = company) {
    await TestBed.configureTestingModule({
      imports: [StatusBarComponent],
      providers: [
        {
          provide: StatusBarService,
          useValue: { period: signal(period).asReadonly(), refresh: jest.fn() },
        },
        { provide: AuthService, useValue: { currentUser: signal({ organization }) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(StatusBarComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const open: CurrentPeriod = {
    id: 'p1', startDate: '2026-09-01', endDate: '2026-09-30', status: 'OPEN',
  };

  it('nombra la empresa en la que se está actuando', async () => {
    const el = await render(open);
    expect(el.textContent).toContain('Nortex Comercial');
  });

  it('dice el periodo y que está abierto', async () => {
    const el = await render(open);
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { 'status_bar.period_open': 'Período {{period}} abierto' });
    translate.use('es');
    TestBed.inject(LocaleStore).setLanguage('es');
    fixture.detectChanges();
    expect(el.querySelector('.sb__item--ok')).toBeTruthy();
    // The month as it is read, never as it is stored.
    expect(el.textContent).toContain('Período septiembre de 2026 abierto');
  });

  it('distingue un periodo cerrado, que es el que impide trabajar', async () => {
    const el = await render({ ...open, status: 'CLOSED' });
    expect(el.querySelector('.sb__item--closed')).toBeTruthy();
    expect(el.querySelector('.sb__item--ok')).toBeNull();
  });

  it('muestra la moneda base', async () => {
    const el = await render(open);
    expect(el.textContent).toContain('DOP');
  });

  it('no inventa un periodo cuando el inquilino aún no tiene calendario', async () => {
    // Onboarding is a normal state; showing a made-up period would be worse than showing none.
    const el = await render(null);
    expect(el.textContent).not.toContain('status_bar.period_open');
    expect(el.textContent).not.toContain('status_bar.period_closed');
    expect(el.querySelector('.sb__item--ok')).toBeNull();
  });

  it('pide el estado al montarse', async () => {
    await render(open);
    const service = TestBed.inject(StatusBarService);
    expect(service.refresh).toHaveBeenCalled();
  });

  // The shell stays when the company changes: the bar kept saying the other one's period was open.
  it('vuelve a pedirlo al cambiar de empresa, y solo entonces', async () => {
    await render(open, { ...company, id: 'org-a' });
    const refresh = TestBed.inject(StatusBarService).refresh as jest.Mock;
    const session = TestBed.inject(AuthService).currentUser as unknown as WritableSignal<{ organization: Partial<OrganizationContract> }>;
    expect(refresh).toHaveBeenCalledTimes(1);

    session.set({ organization: { ...company, id: 'org-a', legalName: 'Nortex' } });
    TestBed.tick();
    expect(refresh).toHaveBeenCalledTimes(1);
    session.set({ organization: { ...company, id: 'org-b' } });
    TestBed.tick();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
