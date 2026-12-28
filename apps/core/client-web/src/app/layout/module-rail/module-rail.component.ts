import { FitWordDirective } from './fit-word.directive';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { type LucideIconData, LucideAngularModule, Lock } from 'lucide-angular';
import { ActiveModuleService, ReachableModule } from '../../core/modules/active-module.service';
import { moduleIcon } from '../../core/modules/module-icons';
import { ModuleInboxService } from '../../core/inbox/module-inbox.service';

/** One strip entry: what the shell already computed, plus the drawing. */
interface RailItem extends ReachableModule {
  readonly icon: LucideIconData;
  /**
   * Cuántas cosas esperan en este módulo.
   *
   * Es el número que permite saber dónde hay trabajo sin entrar a mirar, que es exactamente lo
   * que un riel de diez módulos no podía decir: había que abrirlos uno a uno.
   */
  readonly pending: number;
}

/**
 * The module division, made visible and primary.
 *
 * ## Why a rail rather than more groups in one list
 *
 * A single scrolling list of every destination makes the reader hold the whole product in their
 * head to find anything. The rail turns that into two decisions — which part of the business, then
 * what inside it — and the second one is short. It also means the panel beside it can keep the same
 * four groups in the same order for every module, which is what makes the second module cost
 * nothing to learn.
 *
 * ## Why modules the user cannot enter stay visible
 *
 * Hidden means unknown. Someone who cannot see that Manufacturing exists cannot ask for it, and
 * support gets the question instead. They appear dimmed with a lock, which is more honest than a
 * menu that quietly differs from one seat to the next.
 *
 * The strip is a `computed` over the shell's own `reachable()`, not a set of template method
 * calls: `buildMenu()` walks a module's routes, and calling it once per module per change
 * detection is work the reader pays for on every keystroke elsewhere in the shell. Sharing the
 * computation with the top-bar variant is also what keeps the two navigations from disagreeing
 * about which modules exist.
 */
@Component({
  selector: 'app-module-rail',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule, FitWordDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './module-rail.component.html',
  styleUrls: ['./module-rail.component.scss'],
})
export class ModuleRailComponent {
  private readonly modules = inject(ActiveModuleService);
  private readonly inbox = inject(ModuleInboxService);

  protected readonly LockIcon = Lock;

  protected readonly items = computed<RailItem[]>(() =>
    // Only the modules this seat can enter (QA M-01). A padlocked Purchasing, Treasury and HR shown
    // to a Member advertised screens it could not open — each click ended in "access denied" —
    // and told every seat which modules the company runs. The ERPs this is measured against show
    // a role its own work, not the catalogue.
    this.modules.reachable().filter((entry) => entry.allowed).map((entry) => ({
      ...entry,
      icon: moduleIcon(entry.module.icon),
      // Un módulo al que no se puede entrar no lleva número: decir que hay tres cosas pendientes
      // detrás de un candado es enseñar el tamaño de algo que no se puede abrir.
      pending: entry.allowed ? this.inbox.countFor(entry.module.id) : 0,
    })),
  );

  /** The module whose panel is on screen — the one the user is looking in. */
  protected readonly activeId = computed(() => this.modules.active()?.id ?? null);

  /**
   * The module the window on screen belongs to, while the user is browsing another one.
   *
   * Browsing moves the highlight to the module being looked at; without a second, quieter mark
   * the user would lose track of where the window they are working in lives. Null when the two
   * coincide, so the rail only ever shows one mark in the ordinary case.
   */
  protected readonly currentId = computed(() =>
    this.modules.isBrowsing() ? (this.modules.current()?.id ?? null) : null,
  );

  /**
   * Show the module's panel. Nothing opens: the user chooses from the panel what to open, or
   * moves on to another module — see `ActiveModuleService.browse`.
   */
  protected open(item: RailItem): void {
    if (!item.allowed) return;
    this.modules.browse(item.module);
  }
}
