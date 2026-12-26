export const REPORTS_PERMISSIONS = {
  REPORTS_VIEW_SALES: 'reports:view_sales',
  REPORTS_VIEW_FINANCIAL: 'reports:view_financial',
  REPORTS_BUILDER_MANAGE: 'reports:builder_manage',

  /** Ad-hoc reporting books built over live ERP data, and the variables they resolve. */
  DATASHEETS_VIEW: 'datasheets:view',
  DATASHEETS_MANAGE: 'datasheets:manage',

  /**
   * The analytical store. A query here can read across modules, which is precisely why it cannot
   * inherit the caller's module permissions by accident.
   */
  ANALYTICS_QUERY: 'analytics:query',
  /**
   * Recompute the company's analytical facts from its ledger: the tenant half of a maintenance
   * operation whose platform half is `platform:analytics:rebuild_facts`. Replaces
   * `analytics:manage_views` and `system:manage_views`, which named a view that no longer exists
   * (AnalyticsRebuildFactsPermission1790203200000).
   */
  ANALYTICS_REBUILD_FACTS: 'analytics:rebuild_facts',

  /** Aggregated sales intelligence. */
  BI_VIEW: 'bi:view',

  /**
   * The document relationship map — SAP's «Mapa de relaciones»: the whole chain a document belongs
   * to, across modules. A view permission because it is read-only and crosses domains; held here,
   * with the other cross-module reads, because the map is a `reportes` concern.
   */
  RELATIONSHIP_MAP_VIEW: 'relationship_map:view',
} as const;
