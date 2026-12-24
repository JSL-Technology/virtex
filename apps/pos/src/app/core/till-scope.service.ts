import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { TerminalConfigService } from './terminal-config.service';

/**
 * Whose what the device keeps is: the company signed in, and the till this device is for it.
 *
 * Two companies may share a counter's machine, and every till is called «main» until someone names
 * it. Keyed by the terminal alone, one company's parked tickets, reserved comprobantes and unsent
 * sales were the other's the moment its cashier signed in — and would have been handed to its server.
 */
@Injectable({ providedIn: 'root' })
export class TillScopeService {
  private readonly auth = inject(AuthService);
  private readonly config = inject(TerminalConfigService);

  readonly scope = computed(() => {
    const organizationId = this.auth.user()?.organizationId;
    const terminalId = this.config.terminalId();
    return organizationId ? `${organizationId}.${terminalId}` : terminalId;
  });
}
