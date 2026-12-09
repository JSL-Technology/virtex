import { PERMISSIONS } from '@virtex/shared/types';
import { ModuleManifest, WindowKind } from '../module-manifest';

/**
 * Treasury: cash, banks and reconciliation.
 *
 * Its four working pages sit under `/accounting/*` while the menu already grouped them as
 * "Tesorería" — menu and URL disagreed. Treasury has a different owner from the general ledger, so
 * it is its own module here. The addresses are kept as they are: moving them is a separate,
 * reversible change with redirects, and doing both at once would make neither reviewable.
 */
export const TESORERIA_MODULE: ModuleManifest = {
  id: 'tesoreria',
  platformModule: 'finanzas',
  titleKey: 'modules.treasury',
  icon: 'Coins',
  basePath: 'accounting',
  order: 5,
  routes: [
    {
      path: 'treasury',
      kind: WindowKind.OVERVIEW,
      permission: PERMISSIONS.TREASURY_VIEW,
      titleKey: 'page_titles.treasury',
      icon: 'Coins',
      entityKeyFn: () => 'tesoreria:dashboard',
      menu: { group: 'inbox', labelKey: 'sidebar.finance.treasury_sub.dashboard' },
      load: () => import('../../../features/accounting/treasury/treasury.page').then((m) => m.TreasuryPage),
    },
    //  Hacia dónde va la caja: la proyección del motor de IA a 90 días (banda P10–P90), lo que la
    //  decide, el plan de caja escrito a partir de esas cifras y escenarios «¿qué pasa si…?».
    {
      path: 'treasury/cash-flow',
      kind: WindowKind.OVERVIEW,
      permission: PERMISSIONS.AI_CASHFLOW_VIEW,
      // On the plans that include the projected cash flow (IA-02).
      feature: 'ai_cashflow',
      // Its screen works on the AI API (`ai/`), which only the products that run on intelligence reach.
      platformModule: 'inteligencia',
      titleKey: 'page_titles.ai_cashflow',
      icon: 'TrendingUp',
      entityKeyFn: () => 'tesoreria:ai-cashflow',
      menu: { group: 'analysis', labelKey: 'page_titles.ai_cashflow' },
      load: () => import('../../../features/ai/cashflow/cashflow.page').then((m) => m.CashflowPage),
    },
    {
      path: 'treasury/bank-accounts/new',
      kind: WindowKind.DRAFT,
      permission: PERMISSIONS.TREASURY_MANAGE_ACCOUNTS,
      titleKey: 'page_titles.bank_account',
      icon: 'Landmark',
      entityKeyFn: () => 'tesoreria:bank-account:new',
      load: () => import('../../../features/accounting/treasury/bank-account-form/bank-account-form.page').then((m) => m.BankAccountFormPage),
    },
    {
      path: 'treasury/bank-accounts/:id/edit',
      kind: WindowKind.DRAFT,
      permission: PERMISSIONS.TREASURY_MANAGE_ACCOUNTS,
      titleKey: 'page_titles.bank_account',
      icon: 'Landmark',
      entityKeyFn: (p) => `tesoreria:bank-account:${p['id']}`,
      load: () => import('../../../features/accounting/treasury/bank-account-form/bank-account-form.page').then((m) => m.BankAccountFormPage),
    },
    {
      // Literal before ':id'-shaped siblings, and before the plain 'reconciliation' list so the
      // import screen is never swallowed by it.
      path: 'reconciliation/import',
      kind: WindowKind.DRAFT,
      permission: PERMISSIONS.RECONCILIATION_IMPORT,
      titleKey: 'page_titles.statement_import',
      icon: 'Upload',
      entityKeyFn: () => 'tesoreria:statement-import',
      load: () => import('../../../features/accounting/reconciliation/statement-import/statement-import.page').then((m) => m.StatementImportPage),
    },
    {
      path: 'reconciliation',
      kind: WindowKind.OVERVIEW,
      permission: PERMISSIONS.RECONCILIATION_VIEW,
      titleKey: 'page_titles.account_reconciliation',
      icon: 'ArrowLeftRight',
      entityKeyFn: () => 'tesoreria:reconciliation',
      menu: { group: 'documents', labelKey: 'sidebar.finance.treasury_sub.reconciliation_manual' },
      load: () => import('../../../features/accounting/reconciliation/account-reconciliation/account-reconciliation.page').then((m) => m.AccountReconciliationPage),
    },
  ],
};

/**
 * Treasury's configuration under `/masters/*`: the bank catalogue and the payment methods.
 *
 * «Bancos» used to be a list deduced from the bank accounts, with no entity behind it; it is the
 * bank catalogue now (`/treasury/banks`). Payment terms moved to Accounting's configuration, where
 * sales and purchasing both read them.
 */
export const TESORERIA_MASTERS_MODULE: ModuleManifest = {
  id: 'tesoreria-masters',
  platformModule: 'finanzas',
  titleKey: 'modules.treasury',
  icon: 'Landmark',
  basePath: 'masters',
  order: 5.1,
  panelOf: 'tesoreria',
  routes: [
    {
      path: 'banks',
      kind: WindowKind.LIST,
      permission: PERMISSIONS.TREASURY_VIEW,
      titleKey: 'masters.banks.banks',
      icon: 'Landmark',
      entityKeyFn: () => 'tesoreria:banks',
      menu: { group: 'configuration', labelKey: 'sidebar.master_data.banks' },
      load: () => import('../../../features/masters/banks/banks.page').then((m) => m.BanksPage),
    },
    {
      path: 'banks/new',
      kind: WindowKind.DRAFT,
      permission: PERMISSIONS.TREASURY_MANAGE_ACCOUNTS,
      titleKey: 'masters.banks.new_bank',
      icon: 'Landmark',
      entityKeyFn: () => 'tesoreria:bank:new',
      load: () => import('../../../features/masters/banks/bank-form/bank-form.page').then((m) => m.BankFormPage),
    },
    {
      path: 'banks/:id/edit',
      kind: WindowKind.DRAFT,
      permission: PERMISSIONS.TREASURY_MANAGE_ACCOUNTS,
      titleKey: 'masters.banks.edit_bank',
      icon: 'Landmark',
      entityKeyFn: (p) => `tesoreria:bank:${p['id']}`,
      load: () => import('../../../features/masters/banks/bank-form/bank-form.page').then((m) => m.BankFormPage),
    },
    {
      path: 'payment-methods',
      kind: WindowKind.LIST,
      permission: PERMISSIONS.TREASURY_VIEW,
      titleKey: 'page_titles.payment_methods',
      icon: 'CreditCard',
      entityKeyFn: () => 'tesoreria:payment-methods',
      menu: { group: 'configuration', labelKey: 'sidebar.master_data.payment_methods' },
      load: () => import('../../../features/masters/payment-methods/payment-methods.page').then((m) => m.PaymentMethodsPage),
    },
  ],
};
