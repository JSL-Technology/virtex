import { ModuleManifest, WindowKind } from '../module-manifest';

/**
 * Accounting: the ledger and everything that closes it.
 *
 * Twenty-two pages, nineteen of them already wired to working endpoints, and not one of them
 * reached a user: `/accounting/*` was absent from the window catalogue, so every link in this
 * module opened the "under construction" card. Nothing here is new work — it is the same pages,
 * declared where the shell can find them.
 */
export const CONTABILIDAD_MODULE: ModuleManifest = {
  id: 'contabilidad',
  platformModule: 'contabilidad',
  titleKey: 'modules.accounting',
  icon: 'Landmark',
  basePath: 'accounting',
  order: 6,
  routes: [
    {
      path: 'chart-of-accounts',
      kind: WindowKind.LIST,
      permission: 'coa:view',
      titleKey: 'page_titles.chart_of_accounts',
      icon: 'ListTree',
      entityKeyFn: () => 'contabilidad:coa',
      menu: { group: 'masters', labelKey: 'sidebar.finance.gl_sub.coa' },
      load: () => import('../../../features/accounting/chart-of-accounts/chart-of-accounts.page').then((m) => m.ChartOfAccountsPage),
    },
    {
      path: 'chart-of-accounts/segments-configuration',
      kind: WindowKind.DRAFT,
      permission: 'coa:edit',
      titleKey: 'page_titles.segment_configuration',
      icon: 'Blocks',
      entityKeyFn: () => 'contabilidad:coa-segments',
      load: () => import('../../../features/accounting/chart-of-accounts/segment-configuration/segment-configuration.page').then((m) => m.SegmentConfigurationPage),
    },
    {
      //  A wizard over two accounts, the server's analysis and a confirmation — not a list of
      //  records nor a document's draft. Opened from the chart of accounts.
      path: 'chart-of-accounts/merge',
      kind: WindowKind.CANVAS,
      permission: 'coa:merge',
      titleKey: 'accounting.merge_tool.account_merge_tool',
      icon: 'GitMerge',
      entityKeyFn: () => 'contabilidad:coa-merge',
      load: () => import('../../../features/accounting/merge-accounts/merge-accounts.page').then((m) => m.MergeAccountsPage),
    },
    {
      path: 'chart-of-accounts/new',
      kind: WindowKind.DRAFT,
      permission: 'coa:create',
      titleKey: 'page_titles.account_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:account:new',
      load: () => import('../../../features/accounting/account-form/account-form.page').then((m) => m.AccountFormPage),
    },
    {
      path: 'chart-of-accounts/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'coa:edit',
      titleKey: 'page_titles.account_edit',
      icon: 'FilePen',
      entityKeyFn: (p) => `contabilidad:account:${p['id']}`,
      load: () => import('../../../features/accounting/account-form/account-form.page').then((m) => m.AccountFormPage),
    },
    {
      path: 'journal-entries',
      kind: WindowKind.LIST,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.journal_entries',
      icon: 'BookOpen',
      entityKeyFn: () => 'contabilidad:journal-entries',
      menu: { group: 'documents', labelKey: 'sidebar.finance.gl_sub.journal' },
      load: () => import('../../../features/accounting/journal-entries/journal-entries.page').then((m) => m.JournalEntriesPage),
    },
    {
      path: 'journal-entries/new',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:create',
      titleKey: 'page_titles.journal_entry_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:entry:new',
      load: () => import('../../../features/accounting/journal-entry-form/journal-entry-form.page').then((m) => m.JournalEntryFormPage),
    },
    {
      //  Un asistente: subir el fichero, mapear las columnas, revisar la previsualización y
      //  confirmar. No hay un borrador que guardar —no existe `FormGroup`, la pantalla es
      //  dirigida por plantilla— y el armazón de borrador impondría un «Guardar» que aquí no
      //  significa nada. Es la misma forma que la importación de datos del área de trabajo.
      path: 'journal-entries/import',
      kind: WindowKind.CANVAS,
      permission: 'journal_entries:create',
      titleKey: 'page_titles.journal_entry_import',
      icon: 'Upload',
      entityKeyFn: () => 'contabilidad:entry-import',
      load: () => import('../../../features/accounting/journal-entries/import/import.page').then((m) => m.JournalEntryImportPage),
    },
    {
      path: 'journal-entries/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:edit',
      titleKey: 'page_titles.journal_entry_edit',
      icon: 'FilePen',
      entityKeyFn: (p) => `contabilidad:entry:${p['id']}`,
      load: () => import('../../../features/accounting/journal-entry-form/journal-entry-form.page').then((m) => m.JournalEntryFormPage),
    },
    {
      path: 'daily-journal',
      kind: WindowKind.LIST,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.daily_journal',
      icon: 'BookText',
      entityKeyFn: () => 'contabilidad:daily-journal',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.gl_sub.book_journal' },
      load: () => import('../../../features/accounting/daily-journal/daily-journal.page').then((m) => m.DailyJournalPage),
    },
    {
      path: 'general-ledger',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      titleKey: 'page_titles.general_ledger',
      icon: 'Library',
      entityKeyFn: () => 'contabilidad:general-ledger',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.gl_sub.book_gl' },
      load: () => import('../../../features/accounting/general-ledger/general-ledger.page').then((m) => m.GeneralLedgerPage),
    },
    {
      path: 'ledgers/new',
      kind: WindowKind.DRAFT,
      permission: 'accounting:manage_ledgers',
      titleKey: 'page_titles.ledger_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:ledger:new',
      load: () => import('../../../features/accounting/ledger-form/app-ledger-form-page').then((m) => m.LedgerFormPage),
    },
    {
      //  Editar un libro reutiliza el mismo formulario (LedgerFormPage acepta `@Input() id`). Vivía en
      //  `general-ledger/:id/edit`, bajo la URL del reporte del mayor: dos conceptos —el reporte de
      //  una cuenta y la configuración de un libro paralelo— compartiendo dirección.
      path: 'ledgers/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'accounting:manage_ledgers',
      titleKey: 'page_titles.ledger_edit',
      icon: 'Layers3',
      entityKeyFn: (p) => `contabilidad:ledger:${p['id']}`,
      load: () => import('../../../features/accounting/ledger-form/app-ledger-form-page').then((m) => m.LedgerFormPage),
    },
    {
      //  El mayor de una cuenta es el conjunto de sus movimientos: se busca dentro de él, se
      //  acota por fechas y se lee de arriba abajo. Es una lista con una cuenta por encima, no un
      //  documento con estado — la cuenta no se emite ni se anula.
      path: 'general-ledger/:accountId',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      icon: 'Library',
      //  El código y el nombre de la cuenta los pone la propia página al cargarla; aquí solo
      //  había un UUID y la palabra «Mayor» en castellano fijo.
      titleKey: 'page_titles.general_ledger',
      entityKeyFn: (p) => `contabilidad:gl:${p['accountId']}`,
      load: () => import('../../../features/accounting/general-ledger/general-ledger.page').then((m) => m.GeneralLedgerPage),
    },
    // The partner ledger (audit H-17): a customer's or supplier's documents with running balance.
    // It replaces «Libros auxiliares», which had no endpoint and rendered an empty state.
    {
      path: 'partner-ledger',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      titleKey: 'page_titles.partner_ledger',
      icon: 'Layers',
      entityKeyFn: () => 'contabilidad:partner-ledger',
      menu: { group: 'analysis', labelKey: 'page_titles.partner_ledger' },
      load: () => import('../../../features/accounting/partner-ledger/partner-ledger.page').then((m) => m.PartnerLedgerPage),
    },
    // The old address, kept so a saved tab or a bookmark still opens the page that replaced it.
    {
      path: 'subsidiary-ledgers',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      titleKey: 'page_titles.partner_ledger',
      icon: 'Layers',
      entityKeyFn: () => 'contabilidad:partner-ledger',
      load: () => import('../../../features/accounting/partner-ledger/partner-ledger.page').then((m) => m.PartnerLedgerPage),
    },
    // Group consolidation (audit 2026-11-07, FINB-33): the engine had no screen. Behind the plan
    // capability on the server (`group_consolidation`) as well as the permission.
    {
      path: 'consolidation',
      kind: WindowKind.LIST,
      permission: 'financials:consolidate',
      // On the plans that include group consolidation, as the API (`@CheckFeature`).
      feature: 'group_consolidation',
      titleKey: 'consolidation.page.title',
      icon: 'GitMerge',
      entityKeyFn: () => 'contabilidad:consolidation',
      menu: { group: 'analysis', labelKey: 'consolidation.page.title' },
      load: () => import('../../../features/accounting/consolidation/consolidation.page').then((m) => m.ConsolidationPage),
    },
    // Recurring entries and entry templates (audit H-21): the server scheduled and stored them;
    // no screen listed, created, paused or used one.
    {
      path: 'recurring-entries',
      kind: WindowKind.LIST,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.recurring_entries',
      icon: 'CalendarRange',
      entityKeyFn: () => 'contabilidad:recurring-entries',
      menu: { group: 'documents', labelKey: 'page_titles.recurring_entries' },
      load: () => import('../../../features/accounting/recurring/recurring-entries.page').then((m) => m.RecurringEntriesPage),
    },
    {
      path: 'recurring-entries/new',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:create',
      titleKey: 'page_titles.recurring_entry_new',
      icon: 'CalendarRange',
      entityKeyFn: () => 'contabilidad:recurring-entry:new',
      load: () => import('../../../features/accounting/recurring/recurring-entry-form.page').then((m) => m.RecurringEntryFormPage),
    },
    {
      path: 'recurring-entries/:id',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.recurring_entry',
      icon: 'CalendarRange',
      entityKeyFn: (p) => `contabilidad:recurring-entry:${p['id']}`,
      load: () => import('../../../features/accounting/recurring/recurring-entry-form.page').then((m) => m.RecurringEntryFormPage),
    },
    {
      path: 'entry-templates',
      kind: WindowKind.LIST,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.entry_templates',
      icon: 'ClipboardList',
      entityKeyFn: () => 'contabilidad:entry-templates',
      menu: { group: 'documents', labelKey: 'page_titles.entry_templates' },
      load: () => import('../../../features/accounting/entry-templates/entry-templates.page').then((m) => m.EntryTemplatesPage),
    },
    {
      path: 'entry-templates/new',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:create',
      titleKey: 'page_titles.entry_template_new',
      icon: 'ClipboardList',
      entityKeyFn: () => 'contabilidad:entry-template:new',
      load: () => import('../../../features/accounting/entry-templates/entry-template-form.page').then((m) => m.EntryTemplateFormPage),
    },
    {
      path: 'entry-templates/:id',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.entry_template',
      icon: 'ClipboardList',
      entityKeyFn: (p) => `contabilidad:entry-template:${p['id']}`,
      load: () => import('../../../features/accounting/entry-templates/entry-template-form.page').then((m) => m.EntryTemplateFormPage),
    },
    // Analytic dimensions (audit H-21): cost centres, projects… their values, and the accounts that
    // require one. The cost-centre register they replace had no screen and no use.
    {
      path: 'dimensions',
      kind: WindowKind.LIST,
      permission: 'dimensions:view',
      titleKey: 'page_titles.dimensions',
      icon: 'Network',
      entityKeyFn: () => 'contabilidad:dimensions',
      menu: { group: 'configuration', labelKey: 'page_titles.dimensions' },
      load: () => import('../../../features/accounting/dimensions/dimensions.page').then((m) => m.DimensionsPage),
    },
    {
      path: 'ledgers',
      kind: WindowKind.LIST,
      permission: 'accounting:manage_ledgers',
      titleKey: 'page_titles.ledgers',
      icon: 'Layers3',
      entityKeyFn: () => 'contabilidad:ledgers',
      menu: { group: 'configuration', labelKey: 'sidebar.finance.gl_sub.multi_ledger' },
      load: () => import('../../../features/accounting/ledger-list/ledger-list.page').then((m) => m.LedgerListPage),
    },
    {
      path: 'journals',
      kind: WindowKind.LIST,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.journals',
      icon: 'NotebookTabs',
      entityKeyFn: () => 'contabilidad:journals',
      menu: { group: 'configuration', labelKey: 'sidebar.finance.gl_sub.journals' },
      load: () => import('../../../features/accounting/journal-list/journal-list.page').then((m) => m.JournalListPage),
    },
    {
      path: 'journals/new',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:create',
      titleKey: 'page_titles.journal_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:journal:new',
      load: () => import('../../../features/accounting/journal-form/journal-form.page').then((m) => m.JournalFormPage),
    },
    {
      //  Editar un diario usa el mismo formulario (JournalFormPage lee `:id`). Sin esta ruta, «Editar»
      //  en la lista de diarios abría la página genérica «en construcción», no el formulario, y nunca
      //  como vista previa.
      path: 'journals/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'journal_entries:view',
      titleKey: 'page_titles.journal_edit',
      icon: 'NotebookTabs',
      entityKeyFn: (p) => `contabilidad:journal:${p['id']}`,
      load: () => import('../../../features/accounting/journal-form/journal-form.page').then((m) => m.JournalFormPage),
    },
    {
      path: 'periods',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      titleKey: 'page_titles.accounting_periods',
      icon: 'CalendarRange',
      entityKeyFn: () => 'contabilidad:periods',
      menu: { group: 'configuration', labelKey: 'sidebar.finance.gl_sub.periods' },
      load: () => import('../../../features/accounting/periods/periods.page').then((m) => m.PeriodsPage),
    },
    // The fixed-asset register (audit H-21): the assets, their depreciation board, the monthly
    // run and the disposal. The server kept the register; no screen showed it.
    {
      path: 'fixed-assets',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.fixed_assets',
      icon: 'Factory',
      entityKeyFn: () => 'contabilidad:fixed-assets',
      menu: { group: 'documents', labelKey: 'page_titles.fixed_assets' },
      load: () => import('../../../features/accounting/fixed-assets/fixed-assets.page').then((m) => m.FixedAssetsPage),
    },
    {
      path: 'fixed-assets/new',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:fixed-asset:new',
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-form.page').then((m) => m.FixedAssetFormPage),
    },
    {
      path: 'fixed-assets/depreciation',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.depreciation_run',
      icon: 'CalendarClock',
      entityKeyFn: () => 'contabilidad:depreciation-run',
      menu: { group: 'documents', labelKey: 'page_titles.depreciation_run' },
      load: () => import('../../../features/accounting/fixed-assets/depreciation-run.page').then((m) => m.DepreciationRunPage),
    },
    // The runs that charged something, and each one (FINB-17): a run's entries lead here.
    {
      path: 'fixed-assets/depreciation-runs',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.depreciation_runs',
      icon: 'History',
      entityKeyFn: () => 'contabilidad:depreciation-runs',
      load: () => import('../../../features/accounting/fixed-assets/depreciation-runs.page').then((m) => m.DepreciationRunsPage),
    },
    {
      path: 'fixed-assets/depreciation-runs/:id',
      kind: WindowKind.DOCUMENT,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.depreciation_run_detail',
      icon: 'CalendarClock',
      entityKeyFn: (p) => `contabilidad:depreciation-run:${p['id']}`,
      load: () => import('../../../features/accounting/fixed-assets/depreciation-run-detail.page').then((m) => m.DepreciationRunDetailPage),
    },
    // Asset categories and the tax book (FINB-16): what an asset starts with, the authority's
    // categories and rates, and the period's tax depreciation against the books. Declared before
    // `fixed-assets/:id`, so none of these paths is read as an asset.
    {
      path: 'fixed-assets/categories',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.fixed_asset_categories',
      icon: 'Tag',
      entityKeyFn: () => 'contabilidad:fixed-asset-categories',
      menu: { group: 'configuration', labelKey: 'page_titles.fixed_asset_categories' },
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-categories.page').then((m) => m.FixedAssetCategoriesPage),
    },
    {
      path: 'fixed-assets/categories/new',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_category_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:fixed-asset-category:new',
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-category-form.page').then((m) => m.FixedAssetCategoryFormPage),
    },
    {
      path: 'fixed-assets/categories/:id',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_category_edit',
      icon: 'FilePen',
      entityKeyFn: (p) => `contabilidad:fixed-asset-category:${p['id']}`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-category-form.page').then((m) => m.FixedAssetCategoryFormPage),
    },
    // A class carried at fair value, revalued whole on one day (IAS 16.36).
    {
      path: 'fixed-assets/categories/:id/revaluation',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_class_revaluation',
      icon: 'Scale',
      entityKeyFn: (p) => `contabilidad:fixed-asset-category:${p['id']}:revaluation`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-class-revaluation.page').then((m) => m.FixedAssetClassRevaluationPage),
    },
    // The register against the ledger (FINB-15): what each account holds in each, and why not alike.
    {
      path: 'fixed-assets/reconciliation',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.fixed_asset_reconciliation',
      icon: 'GitCompareArrows',
      entityKeyFn: () => 'contabilidad:fixed-asset-reconciliation',
      menu: { group: 'analysis', labelKey: 'page_titles.fixed_asset_reconciliation' },
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-reconciliation.page').then((m) => m.FixedAssetReconciliationPage),
    },
    {
      path: 'fixed-assets/tax-depreciation',
      kind: WindowKind.LIST,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.tax_depreciation',
      icon: 'Receipt',
      entityKeyFn: () => 'contabilidad:tax-depreciation',
      menu: { group: 'analysis', labelKey: 'page_titles.tax_depreciation' },
      load: () => import('../../../features/accounting/fixed-assets/tax-depreciation.page').then((m) => m.TaxDepreciationPage),
    },
    // Restatement for inflation (FIN-AC-04): statements in constant currency where the economy calls
    // for them (IAS 29). The close books it under the company's policy; this window shows the month's
    // restatement and the index it multiplies by, restates a month by hand and keeps the runs.
    {
      path: 'inflation-adjustment',
      kind: WindowKind.LIST,
      permission: 'accounting:view',
      titleKey: 'page_titles.inflation_adjustment',
      icon: 'TrendingUp',
      entityKeyFn: () => 'contabilidad:inflation-adjustment',
      menu: { group: 'documents', labelKey: 'page_titles.inflation_adjustment' },
      load: () => import('../../../features/accounting/inflation-adjustment/inflation-adjustment.page').then((m) => m.InflationAdjustmentPage),
    },
    {
      path: 'fixed-assets/:id',
      kind: WindowKind.DOCUMENT,
      permission: 'fixed_assets:view',
      titleKey: 'page_titles.fixed_asset',
      icon: 'Factory',
      entityKeyFn: (p) => `contabilidad:fixed-asset:${p['id']}`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset.page').then((m) => m.FixedAssetPage),
    },
    {
      path: 'fixed-assets/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_edit',
      icon: 'FilePen',
      entityKeyFn: (p) => `contabilidad:fixed-asset:${p['id']}:edit`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-form.page').then((m) => m.FixedAssetFormPage),
    },
    {
      path: 'fixed-assets/:id/capitalization',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_capitalization',
      icon: 'FilePen',
      entityKeyFn: (p) => `contabilidad:fixed-asset:${p['id']}:capitalization`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-capitalization.page').then((m) => m.FixedAssetCapitalizationPage),
    },
    {
      // An addition, an impairment or its reversal (FINB-16): `?type=`.
      path: 'fixed-assets/:id/events/new',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:manage',
      titleKey: 'page_titles.fixed_asset_event',
      icon: 'FilePen',
      entityKeyFn: (p, q) => `contabilidad:fixed-asset:${p['id']}:event:${q?.['type'] ?? 'ADDITION'}`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-event.page').then((m) => m.FixedAssetEventPage),
    },
    {
      path: 'fixed-assets/:id/dispose',
      kind: WindowKind.DRAFT,
      permission: 'fixed_assets:dispose',
      titleKey: 'page_titles.fixed_asset_dispose',
      icon: 'FileMinus',
      entityKeyFn: (p) => `contabilidad:fixed-asset:${p['id']}:dispose`,
      load: () => import('../../../features/accounting/fixed-assets/fixed-asset-dispose.page').then((m) => m.FixedAssetDisposePage),
    },
    // Budgets (audit H-16): the monthly targets the budget control and the variance report use.
    {
      path: 'budgets',
      kind: WindowKind.LIST,
      permission: 'budgets:view',
      titleKey: 'page_titles.budgets',
      icon: 'Scale',
      entityKeyFn: () => 'contabilidad:budgets',
      menu: { group: 'documents', labelKey: 'page_titles.budgets' },
      load: () => import('../../../features/accounting/budgets/budgets.page').then((m) => m.BudgetsPage),
    },
    {
      path: 'budgets/new',
      kind: WindowKind.DRAFT,
      permission: 'budgets:manage',
      titleKey: 'page_titles.budget_new',
      icon: 'Scale',
      entityKeyFn: () => 'contabilidad:budget:new',
      load: () => import('../../../features/accounting/budgets/budget-form.page').then((m) => m.BudgetFormPage),
    },
    {
      path: 'budgets/:id',
      kind: WindowKind.DRAFT,
      permission: 'budgets:view',
      titleKey: 'page_titles.budget',
      icon: 'Scale',
      entityKeyFn: (p) => `contabilidad:budget:${p['id']}`,
      load: () => import('../../../features/accounting/budgets/budget-form.page').then((m) => m.BudgetFormPage),
    },
    {
      path: 'variance-analysis',
      kind: WindowKind.OVERVIEW,
      permission: 'budgets:view',
      titleKey: 'page_titles.variance_analysis',
      icon: 'GitCompareArrows',
      entityKeyFn: () => 'contabilidad:variance',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.gl_sub.variance_analysis' },
      load: () => import('../../../features/accounting/variance-analysis/variance-analysis.page').then((m) => m.VarianceAnalysisPage),
    },
    {
      path: 'closing/annual-close',
      kind: WindowKind.OVERVIEW,
      permission: 'accounting:close_year',
      titleKey: 'page_titles.close_year',
      icon: 'CalendarCheck',
      entityKeyFn: () => 'contabilidad:annual-close',
      menu: { group: 'documents', labelKey: 'sidebar.finance.gl_sub.closing_annual' },
      load: () => import('../../../features/accounting/closing/annual-close/annual-close.page').then((m) => m.AnnualClosePage),
    },
    /*
     * The corrections an external audit proposes to a year that is already closed.
     *
     * The whole feature was unreachable: the server's `AuditAdjustmentsService`, its entities and
     * its approval workflow were registered in no module and exposed by no route, so there was
     * nothing for a menu entry to point at. See `AuditAdjustmentsController`.
     */
    {
      path: 'audit-adjustments',
      kind: WindowKind.LIST,
      permission: 'audit:view_trail',
      titleKey: 'page_titles.audit_adjustments',
      icon: 'ScrollText',
      entityKeyFn: () => 'contabilidad:audit-adjustments',
      menu: { group: 'documents', labelKey: 'page_titles.audit_adjustments' },
      load: () => import('../../../features/accounting/audit-adjustments/audit-adjustments.page').then((m) => m.AuditAdjustmentsPage),
    },
    {
      path: 'audit-adjustments/new',
      kind: WindowKind.DRAFT,
      permission: 'audit:propose_adjustment',
      titleKey: 'page_titles.audit_adjustment_new',
      icon: 'FilePlus',
      entityKeyFn: () => 'contabilidad:audit-adjustment:new',
      load: () => import('../../../features/accounting/audit-adjustments/audit-adjustment-form/audit-adjustment-form.page').then((m) => m.AuditAdjustmentFormPage),
    },
    // Declared after `new`, so the literal never loses the match to the parameter. A proposal had
    // no page of its own: the list's rows could not be opened, so nobody could see its lines, its
    // evidence or the entry it became.
    {
      path: 'audit-adjustments/:id',
      kind: WindowKind.DOCUMENT,
      permission: 'audit:view_trail',
      titleKey: 'page_titles.audit_adjustment',
      icon: 'ScrollText',
      entityKeyFn: (p) => `contabilidad:audit-adjustment:${p['id']}`,
      load: () => import('../../../features/accounting/audit-adjustments/audit-adjustment-detail/audit-adjustment-detail.page').then((m) => m.AuditAdjustmentDetailPage),
    },
    {
      path: 'closing/checklist',
      kind: WindowKind.OVERVIEW,
      permission: 'accounting:view',
      titleKey: 'page_titles.closing_checklists',
      icon: 'ListChecks',
      entityKeyFn: () => 'contabilidad:closing-checklist',
      menu: { group: 'documents', labelKey: 'sidebar.finance.gl_sub.period_close' },
      load: () => import('../../../features/accounting/closing/checklist/checklist.page').then((m) => m.ChecklistPage),
    },
  ],
};

/**
 * The financial statements, in Accounting's panel.
 *
 * They are served under `/reports/*` — the addresses predate this panel and are kept — so they are
 * a satellite: their own URL prefix, Accounting's menu. Balance sheet, income statement, trial
 * balance and cash flow are where an accountant looks for them in Odoo, NetSuite and SAP alike:
 * beside the ledger they are computed from, not in a separate analytics module.
 */
export const CONTABILIDAD_REPORTS_MODULE: ModuleManifest = {
  id: 'contabilidad-reportes',
  platformModule: 'contabilidad',
  titleKey: 'modules.accounting',
  icon: 'Landmark',
  basePath: 'reports',
  order: 6,
  panelOf: 'contabilidad',
  routes: [
    {
      path: 'financial-statements/balance-sheet',
      kind: WindowKind.OVERVIEW,
      permission: 'reports:view_financial',
      titleKey: 'page_titles.balance_sheet',
      icon: 'Scale',
      entityKeyFn: () => 'analisis:balance-sheet',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.statements_sub.balance_sheet' },
      load: () => import('../../../features/reports/financial-statements/balance-sheet/balance-sheet.page').then((m) => m.BalanceSheetPage),
    },
    {
      path: 'financial-statements/income-statement',
      kind: WindowKind.OVERVIEW,
      permission: 'reports:view_financial',
      titleKey: 'page_titles.income_statement',
      icon: 'TrendingUp',
      entityKeyFn: () => 'analisis:income-statement',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.statements_sub.income_statement' },
      load: () => import('../../../features/reports/financial-statements/income-statement/income-statement.page').then((m) => m.IncomeStatementPage),
    },
    {
      path: 'financial-statements/trial-balance',
      kind: WindowKind.OVERVIEW,
      permission: 'reports:view_financial',
      titleKey: 'page_titles.trial_balance',
      icon: 'Scale',
      entityKeyFn: () => 'analisis:trial-balance',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.statements_sub.trial_balance' },
      load: () => import('../../../features/reports/financial-statements/trial-balance/trial-balance.page').then((m) => m.TrialBalancePage),
    },
    {
      path: 'financial-statements/cash-flow',
      kind: WindowKind.OVERVIEW,
      permission: 'reports:view_financial',
      titleKey: 'page_titles.cash_flow',
      icon: 'Waves',
      entityKeyFn: () => 'analisis:cash-flow',
      menu: { group: 'analysis', labelKey: 'sidebar.finance.statements_sub.cash_flow' },
      load: () => import('../../../features/reports/financial-statements/cash-flow/cash-flow.page').then((m) => m.CashFlowPage),
    },
    // The periodic fiscal returns and their filing calendar (audit H-08): DGII 606/607/608/609,
    // SAT electronic accounting. They were a download form in Settings › Fiscal, and the 608, 609
    // and the SAT files had no screen at all.
    {
      path: 'fiscal-returns',
      kind: WindowKind.LIST,
      permission: 'reports:view_financial',
      titleKey: 'page_titles.fiscal_returns',
      icon: 'CalendarCheck',
      entityKeyFn: () => 'contabilidad:fiscal-returns',
      menu: { group: 'analysis', labelKey: 'page_titles.fiscal_returns' },
      load: () => import('../../../features/accounting/fiscal-returns/fiscal-returns.page').then((m) => m.FiscalReturnsPage),
    },
  ],
};

/**
 * Accounting's configuration lists that live under `/masters/*`: tax codes, currencies and payment
 * terms.
 *
 * They sat in an «Administración» module of their own, next to branches and the extensions
 * marketplace — a module no reference ERP has. Tax codes and currencies are accounting
 * configuration everywhere (Odoo «Contabilidad › Configuración», NetSuite «Setup › Accounting»);
 * payment terms are an accounting list that sales and purchasing both read, which is why Odoo and
 * NetSuite keep them there rather than in Treasury.
 */
export const CONTABILIDAD_MASTERS_MODULE: ModuleManifest = {
  id: 'contabilidad-masters',
  platformModule: 'contabilidad',
  titleKey: 'modules.accounting',
  icon: 'Landmark',
  basePath: 'masters',
  order: 6,
  panelOf: 'contabilidad',
  routes: [
    {
      path: 'taxes',
      kind: WindowKind.LIST,
      permission: 'taxes:view',
      titleKey: 'page_titles.taxes',
      icon: 'Percent',
      entityKeyFn: () => 'contabilidad:taxes',
      menu: { group: 'configuration', labelKey: 'sidebar.master_data.taxes' },
      load: () => import('../../../features/masters/taxes/taxes.page').then((m) => m.TaxesPage),
    },
    {
      path: 'taxes/new',
      kind: WindowKind.DRAFT,
      permission: 'taxes:create',
      titleKey: 'page_titles.tax_new',
      icon: 'Percent',
      entityKeyFn: () => 'contabilidad:tax:new',
      load: () => import('../../../features/masters/taxes/tax-form/tax-form.page').then((m) => m.TaxFormPage),
    },
    {
      path: 'taxes/:id/edit',
      kind: WindowKind.DRAFT,
      permission: 'taxes:edit',
      titleKey: 'page_titles.tax_edit',
      icon: 'Percent',
      entityKeyFn: (p) => `contabilidad:tax:${p['id']}`,
      load: () => import('../../../features/masters/taxes/tax-form/tax-form.page').then((m) => m.TaxFormPage),
    },
    {
      path: 'currencies',
      kind: WindowKind.LIST,
      permission: 'currencies:view',
      titleKey: 'page_titles.currencies',
      icon: 'Banknote',
      entityKeyFn: () => 'contabilidad:currencies',
      menu: { group: 'configuration', labelKey: 'sidebar.master_data.currencies' },
      load: () => import('../../../features/masters/currencies/currencies.page').then((m) => m.CurrenciesPage),
    },
    // The rates documents convert at (audit H-09): the history, the company's own, a lookup.
    {
      path: 'currencies/exchange-rates',
      kind: WindowKind.LIST,
      permission: 'currencies:view',
      titleKey: 'page_titles.exchange_rates',
      icon: 'Coins',
      entityKeyFn: () => 'contabilidad:exchange-rates',
      menu: { group: 'configuration', labelKey: 'page_titles.exchange_rates' },
      load: () => import('../../../features/masters/exchange-rates/exchange-rates.page').then((m) => m.ExchangeRatesPage),
    },
    // The authority's registry of taxpayers (ADR-0034). Kept by whoever runs the platform, for every company.
    {
      path: 'taxpayer-registry',
      kind: WindowKind.OVERVIEW,
      permission: 'platform:reference_data:manage',
      platformModule: 'configuracion',
      titleKey: 'page_titles.taxpayer_registry',
      icon: 'Library',
      entityKeyFn: () => 'contabilidad:taxpayer-registry',
      menu: { group: 'configuration', labelKey: 'page_titles.taxpayer_registry' },
      load: () => import('../../../features/masters/taxpayer-registry/taxpayer-registry.page').then((m) => m.TaxpayerRegistryPage),
    },
    {
      path: 'payment-terms',
      kind: WindowKind.LIST,
      permission: 'treasury:view',
      titleKey: 'page_titles.payment_terms',
      icon: 'Clock',
      entityKeyFn: () => 'contabilidad:payment-terms',
      menu: { group: 'configuration', labelKey: 'sidebar.master_data.payment_terms' },
      load: () => import('../../../features/masters/payment-terms/payment-terms.page').then((m) => m.PaymentTermsPage),
    },
  ],
};
