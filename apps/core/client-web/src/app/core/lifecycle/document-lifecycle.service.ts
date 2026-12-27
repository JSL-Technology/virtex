import { Injectable, computed, inject, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DocumentLifecycle } from '@virtex/shared/types';

import { environment } from '../../../environments/environment';
import { refreshable } from '../http/reads/refreshable';

/**
 * Los ciclos de vida declarados, leídos una vez.
 *
 * ## Por qué se piden al servidor y no se escriben aquí
 *
 * Porque el servidor es quien RECHAZA una transición. Una copia en el navegador se desincroniza en
 * la primera regla que alguien cambie en un solo sitio, y el síntoma es el peor posible: un botón
 * que se ve habilitado y una petición que vuelve con un error que el usuario no puede explicarse.
 * Con esto, la tira de etapas que se dibuja es literalmente la tabla con la que el servidor decide.
 *
 * ## Por qué una sola petición y una sola vez
 *
 * No son datos de ningún inquilino ni cambian durante una sesión: son las reglas del producto. Se
 * piden al arrancar el primer documento que las necesite y se guardan. Un fallo no se reintenta en
 * bucle — se deja sin tira, que es honesto: mejor no dibujar el recorrido que dibujar uno inventado.
 */
@Injectable({ providedIn: 'root' })
export class DocumentLifecycleService {
  private readonly http = inject(HttpClient);
  private readonly read = refreshable(() => this.http.get<DocumentLifecycle[]>(`${environment.apiUrl}/lifecycles`));

  /** Por tipo de documento. Falta el que no se haya leído y el que su módulo no declare, que todavía es la mayoría. */
  readonly lifecycles = computed<ReadonlyMap<string, DocumentLifecycle>>(
    () => new Map((this.read.value() ?? []).map((lifecycle) => [lifecycle.documentType, lifecycle])),
  );

  /** Se asegura de haberlos leído. Llamarlo dos veces no dispara dos peticiones; tras un fallo, sí vuelve a preguntar. */
  load(): void {
    if (untracked(this.read.state) === 'failed') this.read.load();
    else this.read.ensure();
  }
}
