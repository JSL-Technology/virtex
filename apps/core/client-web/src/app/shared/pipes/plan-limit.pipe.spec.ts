import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import catalogue from '../../../assets/i18n/es.json';
import type { PlanLimit } from '../../core/models/plan.model';
import { PlanLimitPipe } from './plan-limit.pipe';

describe('PlanLimitPipe', () => {
  it.each<[PlanLimit, string]>([
    [{ resource: 'users', limit: 10, period: 'lifetime' }, 'Hasta 10 usuarios'],
    [{ resource: 'users', limit: 1, period: 'lifetime' }, 'Hasta 1 usuario'],
    [{ resource: 'invoices', limit: 1000, period: 'monthly' }, '1,000 facturas al mes'],
    [{ resource: 'subsidiaries', limit: 0, period: 'lifetime' }, 'Sin subsidiarias'],
    [{ resource: 'ai_credits', limit: -1, period: 'monthly' }, 'Sin límite de créditos de IA'],
  ])('%o → «%s»', (limit, sentence) => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()], providers: [PlanLimitPipe] });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    expect(TestBed.inject(PlanLimitPipe).transform(limit)).toBe(sentence);
  });
});
