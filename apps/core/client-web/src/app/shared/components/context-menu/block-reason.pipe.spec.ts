import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { BlockReasonPipe } from './block-reason.pipe';
import { onlyInStatus } from './context-menu.types';

/** The reason an action waits is written once, by the engine, in each language's own list style. */
describe('BlockReasonPipe', () => {
  const words: Record<string, string> = { 's.SENT': 'Enviada', 's.PART': 'Recibida en parte', 's.DRAFT': 'Borrador' };
  const pipe = (language: 'es' | 'en') => {
    TestBed.configureTestingModule({
      providers: [
        BlockReasonPipe,
        {
          provide: TranslateService,
          useValue: { instant: (key: string, params?: { statuses?: string }) => words[key] ?? (params?.statuses ? `solo en ${params.statuses}` : key) },
        },
      ],
    });
    TestBed.inject(LocaleStore).setLanguage(language);
    return TestBed.inject(BlockReasonPipe);
  };

  it('names the states in which it can be done, joined as the language joins them', () => {
    expect(pipe('es').transform(onlyInStatus('DRAFT', ['SENT', 'PART'], 's.'))).toBe('solo en Enviada o Recibida en parte');
  });

  it('joins them in English too', () => {
    expect(pipe('en').transform({ statuses: ['s.SENT', 's.PART'] })).toBe('solo en Enviada or Recibida en parte');
  });

  it('says what is not a state with its own sentence, and nothing when nothing holds it back', () => {
    expect(pipe('es').transform({ key: 'purchasing.orders.form.nothing_to_bill' })).toBe('purchasing.orders.form.nothing_to_bill');
    expect(onlyInStatus('SENT', ['SENT'], 's.')).toBeNull();
    expect(TestBed.inject(BlockReasonPipe).transform(null)).toBe('');
  });

  it('a record that has not loaded its state waits like any other', () => {
    expect(onlyInStatus(undefined, ['SENT'], 's.')).toEqual({ statuses: ['s.SENT'] });
  });
});
