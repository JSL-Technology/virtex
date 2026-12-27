import {
  afterNextRender,
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  HostListener,
  inject,
  Injector,
  Input,
  signal,
  Type,
  untracked,
  viewChild,
} from '@angular/core';
import { NgComponentOutlet, NgTemplateOutlet, DOCUMENT } from '@angular/common';
import { Router } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { TranslateService } from '@ngx-translate/core';
import { LucideAngularModule, ArrowLeft, Search, Lock, CheckCircle2 } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';

import { environment } from '../../../../environments/environment';
import { settingsFragment } from '../../../core/navigation/settings-address';
import { DialogService } from '../../../core/services/dialog.service';
import { WindowReadsService } from '../../../core/http/reads/window-reads.service';
import { WINDOW_SURFACE, type WindowSurface } from '../../../core/http/reads/window-surface';
import { WindowReadsNoticeComponent } from '../../../core/tabs/components/window-reads-notice.component';
import {
  SETTINGS_GROUPS,
  SettingsCatalogue,
  SettingsSectionDef,
  SettingsShellService,
} from '../shell';
import { VxDialogComponent } from '../../../shared/components/dialog';

/** Below this width the sidebar and the section cannot both be readable: one pane at a time. */
const COMPACT_BREAKPOINT = 900;

/** Lower-case, unaccented: «Contabilidad» is found by «contabilidad» and «contabilidád» alike. */
const normalise = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * Settings: every section of the account, the company and its administration, in one place.
 *
 * ## What changed, and why
 *
 * - **Drawn from a registry** (`SETTINGS_SECTIONS`): the sidebar, the page title, the search, the
 *   permissions and the countries a section applies to come from one declaration, so the sidebar
 *   and the page can no longer call a section two different things, and a section someone cannot
 *   open is not offered to them.
 * - **One header for every section**, drawn here: where you are (group › section), what the section
 *   decides, whom it affects (only you / the whole company / administration), its actions, and —
 *   when the person may look but not change — that it is read only and why.
 * - **Nothing is lost without asking.** Escape, the backdrop, the close button and a change of
 *   section all ask first when the section declares unsaved work (`SettingsShellService`).
 * - **A dialog that behaves like one**: focus moves in, stays in, and returns where it was.
 * - **Room to work**: nearly the whole window instead of a 1,100-pixel box, and on a narrow screen
 *   the list of sections and the section take turns instead of squeezing the section to 105 px.
 * - **Searchable**, by name and by the words people use («NCF», «ITBIS», «2FA»…).
 */
@Component({
  selector: 'app-settings-modal',
  standalone: true,
  imports: [NgComponentOutlet, NgTemplateOutlet, VxDialogComponent, LucideAngularModule, TranslateModule, WindowReadsNoticeComponent, ...FORMAT_PIPES],
  templateUrl: './settings-modal.component.html',
  styleUrls: ['./settings-modal.component.scss'],
  providers: [SettingsShellService, { provide: WINDOW_SURFACE, useFactory: () => inject(SettingsModalComponent).surface }],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsModalComponent implements AfterViewInit {
  protected readonly router = inject(Router);
  protected readonly shell = inject(SettingsShellService);
  private readonly catalogue = inject(SettingsCatalogue);
  private readonly dialog = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly title = inject(Title);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly reads = inject(WindowReadsService);

  /** Settings is a window of its own over the tabs: what fails to load here is missing here (V-22). */
  readonly surface: WindowSurface = { id: 'settings', reload: () => void this.reloadSection() };

  protected readonly BackIcon = ArrowLeft;
  protected readonly SearchIcon = Search;
  protected readonly LockIcon = Lock;
  protected readonly SavedIcon = CheckCircle2;
  protected readonly groups = SETTINGS_GROUPS;
  /** What support asks for first. Empty outside a published version. */
  protected readonly version = environment.version;

  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  private readonly sections = viewChild<ElementRef<HTMLElement>>('sections');

  /** The section the address asks for, by any id it has had. */
  readonly requested = signal<string>('my-profile');
  private readonly found = computed(() => this.catalogue.find(this.requested()));
  /** A group inside the section to bring into view (an old id, or `#settings/x/<action>`). */
  readonly focus = computed(() => this.found()?.focus ?? null);
  /** What the fragment asks the section to do on arrival, e.g. `new`. */
  readonly action = signal<string | null>(null);

  readonly query = signal('');
  /** On a narrow screen, which pane is showing. */
  readonly pane = signal<'list' | 'section'>('section');
  readonly compact = signal(false);

  @Input()
  set sectionName(value: string) {
    const [raw, ...rest] = (value || 'my-profile').split('/');
    this.requested.set(raw || 'my-profile');
    this.action.set(rest.join('/') || null);
    // «Settings», with no section named, is the list of them. A wide window shows both.
    this.pane.set(value ? 'section' : 'list');
  }

  /** The sections this person may see, for this company's country. */
  readonly visible = this.catalogue.visible;

  readonly current = computed<SettingsSectionDef | null>(() => this.found()?.section ?? null);
  /** Asked for a section that exists but is not for this person or this company. */
  readonly denied = computed(() => {
    const section = this.current();
    return Boolean(section && !this.visible().includes(section));
  });
  readonly canEdit = computed(() => {
    const section = this.current();
    return Boolean(section && this.catalogue.canEdit(section));
  });
  /** The permission somebody who may only look would need, by its name. */
  protected neededToEdit(section: SettingsSectionDef): string {
    const [permission] = [section.editPermission ?? section.viewPermission ?? ''].flat();
    return `settings.permission_names.${permission.replace(':', '_')}`;
  }
  readonly groupLabel = computed(() => SETTINGS_GROUPS.find((group) => group.id === this.current()?.group)?.labelKey ?? null);

  readonly sectionsByGroup = computed(() =>
    SETTINGS_GROUPS.map((group) => ({ group, sections: this.visible().filter((section) => section.group === group.id) })).filter(
      (entry) => entry.sections.length > 0,
    ),
  );

  /** Sections matching the search, by name, description and the words people use for them. */
  readonly results = computed(() => {
    const words = normalise(this.query().trim()).split(/\s+/).filter(Boolean);
    if (words.length === 0) return null;
    return this.visible().filter((section) => {
      const haystack = normalise(
        [section.labelKey, section.descriptionKey, section.keywordsKey ?? ''].map((key) => (key ? this.translate.instant(key) : '')).join(' '),
      );
      return words.every((word) => haystack.includes(word));
    });
  });

  readonly component = signal<Type<unknown> | null>(null);
  readonly inputs = computed<Record<string, unknown>>(() => ({
    ...(this.current()?.inputs ?? {}),
    ...(this.current()?.focusable ? { focus: this.focus() } : {}),
  }));

  private previousTitle = '';
  private loadToken = 0;

  constructor() {
    // Load the section's component whenever the section changes, and forget the last one's state.
    effect(() => {
      const section = this.current();
      const denied = this.denied();
      untracked(() => {
        this.shell.reset();
        this.shell.canEdit.set(this.canEdit());
        void this.mountSection(denied ? null : section);
      });
    });
    const leave = this.reads.enter(this.surface.id);
    this.destroyRef.onDestroy(() => {
      leave();
      this.reads.clear(this.surface.id);
    });
    effect(() => this.shell.canEdit.set(this.canEdit()));

    // The browser tab says where the person is.
    this.previousTitle = this.title.getTitle();
    effect(() => {
      const section = this.current();
      const label = section ? this.translate.instant(section.labelKey) : '';
      const settings = this.translate.instant('settings.shell.title');
      this.title.setTitle(label ? `${label} · ${settings} | Virtex` : `${settings} | Virtex`);
    });

    this.destroyRef.onDestroy(() => this.title.setTitle(this.previousTitle));
  }

  ngAfterViewInit(): void {
    this.measure();
    this.focusPane();
  }

  /**
   * The section's heading takes the focus: a screen reader announces where the dialog opened. Where
   * only the list is showing, the section it is on does.
   */
  private focusPane(): void {
    afterNextRender(
      () => {
        const list = this.compact() && this.pane() === 'list';
        const target = list ? this.sections()?.nativeElement.querySelector<HTMLElement>('[aria-current]') : this.document.getElementById('settings-section-title');
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  @HostListener('window:resize')
  measure(): void {
    this.compact.set((this.document.defaultView?.innerWidth ?? 1200) < COMPACT_BREAKPOINT);
  }

  isActive(section: SettingsSectionDef): boolean {
    return this.current()?.id === section.id;
  }

  async navigate(section: string): Promise<void> {
    if (section === this.current()?.id) {
      this.showSection();
      return;
    }
    if (!(await this.confirmLeave())) return;
    this.query.set('');
    void this.router.navigate([], { fragment: settingsFragment(section), queryParamsHandling: 'preserve' });
    this.showSection();
    this.content()?.nativeElement.scrollTo?.({ top: 0 });
  }

  /** Enter in the search opens the first match. */
  openFirstResult(): void {
    const first = this.results()?.[0];
    if (first) void this.navigate(first.id);
  }

  showList(): void {
    this.pane.set('list');
    this.focusPane();
  }

  /** One pane at a time takes with it the control that was pressed; side by side, the list keeps the focus. */
  private showSection(): void {
    this.pane.set('section');
    if (this.compact()) this.focusPane();
  }

  async close(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    // Navigate to the current path without the fragment, which is what closes Settings.
    const pathWithoutFragment = this.router.url.split('#')[0];
    void this.router.navigateByUrl(pathWithoutFragment);
  }

  scopeKey(section: SettingsSectionDef): string {
    return `settings.scope.${section.scope}`;
  }

  /**
   * Whether the section may be left. Asks — save, discard or stay — when it declares unsaved work.
   * A section that cannot be saved from outside is offered discard or stay only.
   */
  private async confirmLeave(): Promise<boolean> {
    if (!this.shell.dirty()) return true;
    const section = this.current();
    const decision = await this.dialog.confirmClose({
      message: 'settings.shell.unsaved_message',
      messageParams: { section: section ? this.translate.instant(section.labelKey) : '' },
      allowSave: this.shell.canSave(),
    });
    if (decision === 'cancel') return false;
    if (decision === 'save') return this.shell.save();
    this.shell.discard();
    return true;
  }

  private async mountSection(section: SettingsSectionDef | null): Promise<void> {
    const token = ++this.loadToken;
    this.component.set(null);
    this.reads.clear(this.surface.id);
    if (!section) return;
    const type = await section.load();
    if (token === this.loadToken) this.component.set(type);
  }

  /** Loads the section again after a failed read, asking first when that would lose unsaved work. */
  private async reloadSection(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    this.shell.reset();
    this.shell.canEdit.set(this.canEdit());
    await this.mountSection(this.denied() ? null : this.current());
  }
}
