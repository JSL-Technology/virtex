import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { ModuleInbox } from '@virtex/shared/types';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';

/**
 * Lo que está pendiente, por módulo.
 *
 * ## Por qué una sola consulta y no una por módulo
 *
 * El riel pinta hasta diez insignias, la bandeja las enumera e Inicio enseña las primeras. Con una
 * petición por módulo serían diez viajes en cada carga, y —peor— diez respuestas que pueden
 * discrepar: la insignia diría 3 y la bandeja mostraría 2 porque una llegó un segundo después. Una
 * sola respuesta no puede desmentirse a sí misma.
 *
 * ## Por qué se refresca a mano y no en bucle
 *
 * Un sondeo cada pocos segundos multiplica por diez el coste de cada sesión abierta para cambiar
 * un número que casi nunca cambia. Se pide al entrar —Inicio es lo primero que se abre— y después de
 * cada acción que pueda haber vaciado una cola, que es cuando de verdad cambió.
 */
@Injectable({ providedIn: 'root' })
export class ModuleInboxService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tenancy = inject(ActiveOrganizationService);

  /** De quién y en qué empresa: lo pendiente de otra persona, o de otra empresa, no es de esta. */
  private readonly owner = computed(() => `${this.auth.currentUser()?.id ?? ''}@${this.tenancy.organization()?.id ?? ''}`);

  /** Vuelve a «no se sabe» en cuanto cambia la persona o la empresa. */
  private readonly state = linkedSignal<string, ModuleInbox[] | null>({ source: this.owner, computation: () => null });
  private readonly loading = signal(false);

  readonly modules = computed<readonly ModuleInbox[]>(() => this.state() ?? []);

  /** Alguna vez contestó. Antes de eso, cero pendientes no quiere decir nada. */
  readonly known = computed(() => this.state() !== null);

  readonly total = computed(() => this.modules().reduce((sum, module) => sum + module.count, 0));

  /** Todo lo que se cuenta se pudo leer. Si no, el total es un mínimo, y quien lo lee debe saberlo. */
  readonly complete = computed(() => this.modules().every((module) => module.complete));

  readonly isLoading = this.loading.asReadonly();

  /** Lo pendiente de un módulo, para su insignia. Cero si no tiene nada o aún no se ha pedido. */
  countFor(moduleId: string): number {
    return this.modules().find((m) => m.moduleId === moduleId)?.count ?? 0;
  }

  /**
   * Vuelve a preguntar.
   *
   * Un fallo deja la bandeja como estaba: vaciarla diría que no hay nada pendiente, que es una
   * afirmación mucho más fuerte —y más peligrosa— que «no pude preguntar». La ventana que pidió la
   * lectura ya avisa de que falta (`readFailuresInterceptor`).
   */
  async refresh(): Promise<void> {
    const owner = this.owner();
    this.loading.set(true);
    try {
      const modules = await firstValueFrom(this.http.get<ModuleInbox[]>(`${environment.apiUrl}/me/inbox`));
      // La respuesta de la empresa de antes, si se cambió mientras llegaba, no es la de ahora.
      if (owner === this.owner()) this.state.set(modules ?? []);
    } catch (error) {
      console.info('[inbox] no se pudo leer el trabajo pendiente', error);
    } finally {
      this.loading.set(false);
    }
  }
}
