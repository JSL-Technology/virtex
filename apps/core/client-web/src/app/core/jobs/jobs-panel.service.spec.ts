import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { NEVER, of, throwError } from 'rxjs';

import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import { JobsPanelService, TenantJob } from './jobs-panel.service';

/**
 * Lo que hay que garantizar aquí no es que la lista llegue: es que el sondeo se detenga, y que sea de
 * la empresa que se está mirando.
 *
 * Un panel que vuelve a preguntar cada cinco segundos para siempre multiplica el coste de cada
 * sesión abierta para cambiar un número que casi nunca cambia. Y un fallo de red no puede vaciar
 * la lista: decir «no hay trabajos» es una afirmación mucho más fuerte que «no pude preguntar».
 */
describe('JobsPanelService', () => {
  const job = (state: TenantJob['state']): TenantJob => ({
    id: state,
    queue: 'account-jobs',
    name: 'merge-accounts',
    state,
    progress: null,
    createdAt: '2026-09-20T10:00:00.000Z',
    finishedAt: null,
    failedReason: null,
  });

  const company = signal<{ id: string } | null>(null);
  let get: jest.Mock;

  const open = () => {
    const service = TestBed.inject(JobsPanelService);
    TestBed.tick();
    return service;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    company.set({ id: 'o1' });
    get = jest.fn().mockReturnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: { get } },
        { provide: ActiveOrganizationService, useValue: { organization: company } },
      ],
    });
  });

  afterEach(() => jest.useRealTimers());

  it('con la cola vacía no programa ninguna consulta más', () => {
    open();
    jest.advanceTimersByTime(60_000);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('mientras haya algo en marcha, vuelve a preguntar, y se detiene en cuanto el último termina', () => {
    get.mockReturnValueOnce(of([job('active')])).mockReturnValueOnce(of([job('active')])).mockReturnValue(of([job('completed')]));
    const service = open();
    jest.advanceTimersByTime(5000);
    expect(get).toHaveBeenCalledTimes(2);
    expect(service.running()).toHaveLength(1);
    jest.advanceTimersByTime(60_000);
    expect(get).toHaveBeenCalledTimes(3);
    expect(service.running()).toHaveLength(0);
  });

  it('un fallo conserva lo último conocido en vez de vaciar la lista, y se sigue preguntando', () => {
    get.mockReturnValueOnce(of([job('active')])).mockReturnValue(throwError(() => new Error('sin red')));
    const service = open();
    jest.advanceTimersByTime(10_000);
    expect(get).toHaveBeenCalledTimes(3);
    expect(service.jobs()).toHaveLength(1);
  });

  it('separa los que fallaron de los que siguen', () => {
    get.mockReturnValue(of([job('active'), job('failed'), job('completed'), job('waiting')]));
    const service = open();
    expect(service.running().map((j) => j.state)).toEqual(['active', 'waiting']);
    expect(service.failed().map((j) => j.state)).toEqual(['failed']);
  });

  it('al cambiar de empresa no enseña los trabajos de la anterior mientras llegan los suyos', () => {
    get.mockReturnValueOnce(of([job('failed')])).mockReturnValue(NEVER);
    const service = open();
    expect(service.failed()).toHaveLength(1);
    company.set({ id: 'o2' });
    TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    expect(service.failed()).toHaveLength(0);
  });

  it('sin empresa deja de preguntar y no enseña nada', () => {
    get.mockReturnValue(of([job('active')]));
    const service = open();
    company.set(null);
    TestBed.tick();
    jest.advanceTimersByTime(60_000);
    expect(service.jobs()).toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
