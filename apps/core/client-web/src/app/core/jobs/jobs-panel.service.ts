import { Injectable, computed, effect, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

import { environment } from '../../../environments/environment';
import { refreshable } from '../http/reads/refreshable';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';

export interface TenantJob {
  id: string;
  queue: string;
  name: string;
  state: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'unknown';
  progress: number | null;
  createdAt: string;
  finishedAt: string | null;
  failedReason: string | null;
}

/**
 * Cinco segundos: lo bastante para que un trabajo de unos segundos se vea terminar, y lo bastante
 * espaciado para que una sesión abierta toda la tarde con la cola vacía no haga una sola
 * petición de más — porque con la cola vacía no se programa ninguna.
 */
const LOOK_AGAIN_MS = 5000;

const isRunning = (job: TenantJob) => job.state === 'active' || job.state === 'waiting' || job.state === 'delayed';

/**
 * Los trabajos largos que esta empresa tiene en marcha.
 *
 * ## Por qué esto existe
 *
 * Fusionar cuentas, postear entre empresas o generar asientos recurrentes se encolan: la pantalla
 * responde de inmediato y el trabajo ocurre después. Sin panel, la única señal que recibe una
 * persona es que nada cambia — y si el trabajo falla, tras tres reintentos, no se entera nadie
 * salvo el registro del servidor.
 *
 * ## Por qué sondea, y solo mientras haya algo corriendo
 *
 * Un trabajo en marcha es justo el caso en el que el estado cambia solo, sin que el usuario haga
 * nada, así que aquí el sondeo sí se gana su coste. Se detiene en cuanto no queda ninguno activo:
 * sondear una cola vacía es pagar por preguntar siempre lo mismo.
 *
 * ## De qué empresa
 *
 * De la que se está mirando, y lo sigue él: la barra no se cierra al cambiar de empresa, y hasta que
 * volvía a preguntar enseñaba los trabajos de la de antes (auditoría del 27-dic-2026, FU-48).
 */
@Injectable({ providedIn: 'root' })
export class JobsPanelService {
  private readonly http = inject(HttpClient);
  private readonly tenancy = inject(ActiveOrganizationService);
  private readonly company = computed(() => this.tenancy.organization()?.id);

  private readonly read = refreshable(() => this.http.get<TenantJob[]>(`${environment.apiUrl}/me/jobs`), {
    about: this.company,
    again: (jobs) => jobs.some(isRunning) && LOOK_AGAIN_MS,
  });

  readonly jobs = computed<readonly TenantJob[]>(() => this.read.value() ?? []);

  /** Los que siguen en marcha: lo que justifica volver a preguntar. */
  readonly running = computed(() => this.jobs().filter(isRunning));

  /** Los que fallaron y nadie ha visto todavía. Es lo que el panel tiene que destacar. */
  readonly failed = computed(() => this.jobs().filter((job) => job.state === 'failed'));

  constructor() {
    effect(() => (this.company() ? this.read.load() : this.read.clear()));
  }
}
