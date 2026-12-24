import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { FormatService } from '@virtex/shared/ui-i18n';
import { PrinterService } from '../../../core/printer.service';
import { ToastService } from '../../../core/toast.service';
import { DEFAULT_DEVICE_SETTINGS, DeviceSettings, DeviceSettingsService } from '../../../devices/device-settings.service';
import { DevicesService } from '../../../devices/devices.service';
import { TillStore } from '../../../state/till.store';
import { DevicesDialogComponent } from './devices-dialog.component';

/** V6: the till's devices, set on this device and tried from here. */
describe('DevicesDialogComponent', () => {
  const toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };

  function create(shiftOpen = false, saved?: Partial<DeviceSettings>) {
    TestBed.configureTestingModule({
      imports: [DevicesDialogComponent],
      providers: [
        provideTranslateService(),
        {
          provide: TillStore,
          useValue: {
            shiftReady: signal(shiftOpen),
            shift: signal(shiftOpen ? { id: 's1' } : null),
            context: signal({ organization: { commercialName: 'QA-Tienda', legalName: 'QA-Tienda SRL' } }),
          },
        },
        { provide: ToastService, useValue: toast },
        { provide: PrinterService, useValue: { print: jest.fn(async () => undefined) } },
        { provide: FormatService, useValue: { number: (v: number) => String(v), money: (v: number) => String(v), date: () => '2026-12-20 10:00' } },
      ],
    });
    if (saved) TestBed.inject(DeviceSettingsService).save({ ...DEFAULT_DEVICE_SETTINGS, ...saved });
    const fixture = TestBed.createComponent(DevicesDialogComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => jest.clearAllMocks());

  it('shows what is saved when it opens again, every list on its saved choice', () => {
    const { root } = create(false, {
      printerTransport: 'simulator',
      printerColumns: 32,
      drawer: 'printer',
      scaleTransport: 'simulator',
      scaleUnit: 'LB',
    });
    const value = (id: string) => (root.querySelector(`[data-testid="${id}"]`) as HTMLSelectElement).value;
    expect(value('pos-devices-printer')).toBe('simulator');
    expect(value('pos-devices-drawer')).toBe('printer');
    expect(value('pos-devices-scale')).toBe('simulator');
    const selects = Array.from(root.querySelectorAll('select')).map((select) => select.value);
    expect(selects).toEqual(expect.arrayContaining(['32', 'LB']));
  });

  it('saves the choices, prints a test page on the simulated printer, and reads the simulated scale', async () => {
    const { fixture, root } = create();
    const choose = (id: string, value: string) => {
      const select = root.querySelector(`[data-testid="${id}"]`) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    choose('pos-devices-printer', 'simulator');
    choose('pos-devices-drawer', 'printer');
    choose('pos-devices-scale', 'simulator');
    (root.querySelector('[data-testid="pos-devices-save"]') as HTMLButtonElement).click();
    expect(TestBed.inject(DeviceSettingsService).settings()).toMatchObject({ printerTransport: 'simulator', drawer: 'printer', scaleTransport: 'simulator' });

    const devices = TestBed.inject(DevicesService);
    (root.querySelector('[data-testid="pos-devices-test-print"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(devices.simulatedPrinter.printed()).toHaveLength(1);
    expect(root.querySelector('[data-testid="pos-devices-sim-paper"]')?.textContent?.length).toBeGreaterThan(0);

    devices.simulatedScale.weight = 0.75;
    (root.querySelector('[data-testid="pos-devices-test-scale"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="pos-devices-scale-reading"]')?.textContent).toContain('0.75');
  });

  it('does not let the drawer be opened from here during a shift: that is a supervisor\'s, with a reason', () => {
    const { root } = create(true, { printerTransport: 'simulator', drawer: 'printer' });
    expect((root.querySelector('[data-testid="pos-devices-test-drawer"]') as HTMLButtonElement).disabled).toBe(true);
  });
});
