/**
 * Every table the application owns, classified — and the classification is the control.
 *
 * ## Why the previous shape could not work
 *
 * Both the migration that installs the isolation policies and the verifier that checks them asked
 * the same question:
 *
 *     WHERE column_name = 'organization_id' AND is_nullable = 'NO'
 *
 * That is a question about a COLUMN NAME, not about whether a table holds one customer's data. It
 * has three blind spots, and all three are occupied:
 *
 *  1. a tenant table whose column is named something else — `consolidation_maps` carries
 *     `parent_organization_id`;
 *  2. a child table that inherits its tenant from its parent and therefore has no tenant column of
 *     its own — there are nine, and the 23 that ARE covered live in a hand-written list in
 *     `1789002100000-TenantRowLevelSecurity.ts` that nothing checks for completeness;
 *  3. a materialised view, which `table_type = 'BASE TABLE'` excludes and PostgreSQL cannot put a
 *     policy on anyway.
 *
 * A table in any of those three is invisible to the policy installer AND to the verifier, so it
 * ships with no isolation and raises no alarm. The repository has already paid for one instance of
 * this exact mechanism: `1789006000000-TenantColumnNameAndRlsCoverage.ts` records "86 políticas
 * instaladas y 32 tablas de inquilino sin ninguna", fixed by renaming the columns — the symptom —
 * while the mechanism that hid them stayed.
 *
 * ## The rule this file replaces it with
 *
 * Every base table in `public` must be in exactly one of five buckets. Four are listed here by
 * name, because a human decided; the fifth is derived, because the database can answer it.
 *
 *   - PROTECTED    — carries a `tenant_isolation` policy. Derived, not listed.
 *   - SCOPED       — isolated by policies of its own, because a row belongs to two companies or to
 *                    a person rather than to one company (AUDIT-008). Named below with its policies.
 *   - INHERITED    — gets its tenant through a parent, named below with the column that links them.
 *   - GLOBAL       — genuinely shared by every tenant, named below with why.
 *   - CROSS_TENANT — identity and tenancy plumbing that exists before, above or between tenants.
 *
 * A table that matches none of them fails the build. "Nobody remembered" stops being a silent
 * outcome and becomes a red pipeline — the same move this repository already made for CSRF,
 * entitlement and permissions, applied to the one control it had not reached.
 *
 * Adding a table here is deliberately a little tedious: it is a claim that somebody checked.
 */

/** A child table and the parent row it takes its tenant from. */
export interface InheritedTenantTable {
  readonly table: string;
  readonly parent: string;
  /** The column on `table` that points at `parent.id`. Quoted exactly as it exists in the schema. */
  readonly foreignKey: string;
  readonly why: string;
}

/**
 * Tables whose tenant is their parent's.
 *
 * The first 23 came from `1789002100000-TenantRowLevelSecurity.ts`, which introduced the idea and
 * the list. The nine after them are the ones that list had missed — found by classifying the whole
 * schema instead of the subset a column name selects, which is the point of this file.
 */
export const INHERITED_TENANT_TABLES: readonly InheritedTenantTable[] = [
  // ── Declared by the original RLS migration ──────────────────────────────────
  { table: 'account_hierarchy_versions', parent: 'accounts', foreignKey: '"accountId"', why: 'Versión de una jerarquía de cuentas.' },
  { table: 'account_history', parent: 'accounts', foreignKey: 'account_id', why: 'Historial de una cuenta.' },
  { table: 'account_period_locks', parent: 'accounting_periods', foreignKey: '"periodId"', why: 'Bloqueo de un periodo contable.' },
  { table: 'account_segments', parent: 'accounts', foreignKey: 'account_id', why: 'Segmentos del código de una cuenta.' },
  { table: 'bank_transactions', parent: 'bank_statements', foreignKey: 'statement_id', why: 'Líneas de un extracto bancario.' },
  { table: 'budget_lines', parent: 'budgets', foreignKey: 'budget_id', why: 'Líneas de un presupuesto.' },
  { table: 'consolidation_maps', parent: 'accounts', foreignKey: 'subsidiary_account_id', why: 'Mapeo de consolidación; ver nota abajo.' },
  { table: 'customer_addresses', parent: 'customers', foreignKey: 'customer_id', why: 'Direcciones de un cliente.' },
  { table: 'customer_contacts', parent: 'customers', foreignKey: 'customer_id', why: 'Contactos de un cliente.' },
  { table: 'customer_payment_lines', parent: 'customer_payments', foreignKey: 'payment_id', why: 'Líneas de un cobro.' },
  { table: 'dimension_rules', parent: 'dimensions', foreignKey: 'dimension_id', why: 'Reglas de una dimensión analítica.' },
  { table: 'dimension_values', parent: 'dimensions', foreignKey: 'dimension_id', why: 'Valores de una dimensión analítica.' },
  { table: 'invoice_line_item', parent: 'invoices', foreignKey: '"invoiceId"', why: 'Líneas de una factura.' },
  { table: 'journal_entry_lines', parent: 'journal_entries', foreignKey: 'journal_entry_id', why: 'Líneas de un asiento.' },
  { table: 'journal_entry_line_valuations', parent: 'journal_entry_lines', foreignKey: 'journal_entry_line_id', why: 'Valoración de una línea de asiento.' },
  { table: 'ledger_mapping_rule_conditions', parent: 'ledger_mapping_rules', foreignKey: 'rule_id', why: 'Condiciones de una regla de mapeo.' },
  { table: 'price_list_items', parent: 'price_lists', foreignKey: 'price_list_id', why: 'Artículos de una lista de precios.' },
  { table: 'proposed_adjustment_evidence', parent: 'proposed_audit_adjustments', foreignKey: 'proposed_adjustment_id', why: 'Evidencia de un ajuste propuesto.' },
  { table: 'quote_lines', parent: 'quotes', foreignKey: 'quote_id', why: 'Líneas de una cotización.' },
  { table: 'reconciliation_match_lines', parent: 'reconciliation_matches', foreignKey: 'match_id', why: 'Líneas de una conciliación.' },
  { table: 'tax_rules', parent: 'taxes', foreignKey: 'tax_id', why: 'Reglas de un impuesto.' },
  { table: 'vendor_bill_line', parent: 'vendor_bills', foreignKey: '"vendorBillId"', why: 'Líneas de una factura de proveedor.' },
  { table: 'inventory_adjustment_lines', parent: 'inventory_adjustments', foreignKey: 'adjustment_id', why: 'Líneas de un ajuste de inventario.' },
  { table: 'stock_transfer_lines', parent: 'stock_transfers', foreignKey: 'transfer_id', why: 'Líneas de una transferencia entre almacenes.' },

  // ── Found by classifying the whole schema ──────────────────────────────────
  //
  // Nueve tablas de inquilino que llevaban desde el principio sin política y sin aparecer en
  // ningún informe: no tienen `organization_id`, así que el barrido no las veía, y no estaban en
  // la lista de arriba, así que tampoco las heredaban. Entre ellas están el inventario
  // (`stock_items`, `stock_movements`) y los pagos a proveedor (`vendor_payment`).
  { table: 'approval_policy_steps', parent: 'approval_policies', foreignKey: '"policyId"', why: 'Pasos de una política de aprobación.' },
  { table: 'datasheet_sheets', parent: 'datasheet_books', foreignKey: '"bookId"', why: 'Hojas de un libro de cálculo.' },
  { table: 'datasheet_versions', parent: 'datasheet_books', foreignKey: '"bookId"', why: 'Versiones de un libro de cálculo.' },
  { table: 'datasheet_permissions', parent: 'datasheet_books', foreignKey: '"bookId"', why: 'Permisos sobre un libro de cálculo.' },
  { table: 'locations', parent: 'warehouses', foreignKey: 'warehouse_id', why: 'Ubicaciones dentro de un almacén.' },
  { table: 'stock_movements', parent: 'products', foreignKey: 'product_id', why: 'Movimientos de existencias de un producto.' },
  { table: 'vendor_payment', parent: 'vendor_bills', foreignKey: 'vendor_bill_id', why: 'Pagos aplicados a una factura de proveedor.' },
];

/**
 * Tables an earlier migration covered and a later one dropped. Kept so the record of what was
 * classified, and when, stays checkable against those migrations.
 */
export const RETIRED_TENANT_TABLES: readonly UnscopedTableRef[] = [
  { table: 'stock_items', why: 'Nunca escrita; sustituida por stock_levels en StockByWarehouse1789009300000.' },
  {
    table: 'accounts_closure',
    why: 'Cierre de TypeORM que solo guardaba cada cuenta como su propio ancestro; la jerarquía es parent_id (AccountFxTreatmentAndHierarchy1789750000000).',
  },
  {
    table: 'dimension_values_closure',
    why: 'Cierre mantenido y no leído por nada; eliminada en AccountFxTreatmentAndHierarchy1789750000000.',
  },
  {
    table: 'inflation_indices',
    why: 'Tasa mensual por empresa sin forma de cargarla (FIN-AC-04); sustituida por los índices de cada mercado (price_index_values, tenant_price_index_values) en InflationRestatement1789770000000.',
  },
];

interface UnscopedTableRef {
  readonly table: string;
  readonly why: string;
}

/** A table with no tenant, and the reason that is correct. */
export interface UnscopedTable {
  readonly table: string;
  readonly why: string;
}

/**
 * Datos compartidos por todos los inquilinos a propósito: hechos sobre el mundo, el catálogo del
 * producto, y la fontanería del propio esquema.
 */
export const GLOBAL_TABLES: readonly UnscopedTable[] = [
  { table: 'coa_templates', why: 'Plantillas de plan contable por región fiscal.' },
  { table: 'currency', why: 'Catálogo de monedas ISO 4217.' },
  { table: 'dim_time', why: 'Dimensión de calendario del cubo analítico.' },
  { table: 'exchange_rate', why: 'Tipos de cambio publicados.' },
  {
    table: 'exchange_rate_feeds',
    why: 'Estado de cada fuente automática de tasa oficial (observación, activa, desactivada); la cambia la plataforma (FINB-03).',
  },
  {
    table: 'exchange_rate_feed_runs',
    why: 'Bitácora de las lecturas de cada fuente de tasa oficial: qué publicó, qué se escribió y qué no cuadró (FINB-03).',
  },
  { table: 'fiscal_document_type_definitions', why: 'Tipos de comprobante por régimen fiscal.' },
  { table: 'fiscal_reason_codes', why: 'Catálogos de motivos de las autoridades fiscales (anulación), con vigencia y base legal.' },
  { table: 'fiscal_region_tax_templates', why: 'Plantillas de impuesto por región fiscal.' },
  { table: 'fiscal_regions', why: 'Regiones fiscales soportadas.' },
  {
    table: 'fiscal_retention_closures',
    why: 'Bajas de empresas con registros fiscales en conservación. La empresa ya no existe cuando se escribe, así que no puede ser su inquilino. La escribe el disparador de borrado; el rol de la aplicación no tiene ningún permiso sobre ella.',
  },
  {
    table: 'fiscal_retention_policies',
    why: 'Años de conservación obligatoria de los registros fiscales por país (DO: 10 años, Ley 11-92 y Norma 01-2020); los lee el guard de borrado.',
  },
  { table: 'identity_document_types', why: 'Catálogo de tipos de documento de identidad.' },
  { table: 'localization_templates', why: 'Plantillas de localización por país.' },
  { table: 'payroll_income_tax_brackets', why: 'Escalas de retención publicadas por la autoridad.' },
  { table: 'payroll_statutory_contributions', why: 'Contribuciones legales publicadas por la autoridad.' },
  { table: 'payroll_statutory_references', why: 'Referencias legales de nómina.' },
  { table: 'statutory_tax_rates', why: 'Tasas de impuesto legales por país, con vigencia y norma (SP-03).' },
  {
    table: 'price_index_values',
    why: 'Índices generales de precios publicados que prescribe cada mercado (NIC 29), versionados por revisión; los escribe la plataforma (FIN-AC-04).',
  },
  { table: 'report_definitions', why: 'Definiciones de informe por región fiscal, no por inquilino.' },
  { table: 'saas_plan_features', why: 'Catálogo de planes del producto.' },
  { table: 'saas_plan_limits', why: 'Catálogo de planes del producto.' },
  { table: 'saas_plans', why: 'Catálogo de planes del producto.' },
  { table: 'tax_schemes', why: 'Esquemas de impuesto por región fiscal.' },
  { table: 'tax_templates', why: 'Plantillas de impuesto por región fiscal.' },
  { table: 'unit_of_measure', why: 'Catálogo de unidades de medida; solo símbolo, categoría y clave de traducción.' },
  { table: 'ai_knowledge_chunks', why: 'Artículos de ayuda del producto que consulta el asistente; los escribe la API al arrancar, iguales para todos.' },

  // El catálogo de extensiones es global POR DISEÑO: una extensión se publica una vez y se ofrece
  // a todos los inquilinos. Quién puede escribir en él lo decide el nivel de permisos de
  // plataforma (`security/platform-permissions.ts`), no una política de fila.
  { table: 'plugins', why: 'Catálogo compartido de extensiones; protegido por permisos de plataforma.' },
  { table: 'plugin_versions', why: 'Catálogo compartido de extensiones; protegido por permisos de plataforma.' },

  // El plano de control (ADR-0011): infraestructura, no datos de ninguna empresa.
  { table: 'control_plane.cells', why: 'Las celdas de despliegue y su capacidad; las lee la colocación de cada empresa nueva.' },
  { table: 'control_plane.products', why: 'El catálogo de productos y su ciclo de vida (ADR-0014), igual para todos los clientes; solo lectura para la aplicación.' },

  // Fontanería.
  { table: 'migrations', why: 'Registro de migraciones de TypeORM.' },
  { table: 'typeorm_metadata', why: 'Metadatos de vistas de TypeORM.' },
  { table: 'scheduled_job_runs', why: 'Cerrojo de trabajos programados del proceso; no lleva datos de negocio.' },
  { table: 'payment_webhook_events', why: 'Idempotencia de webhooks de Stripe: solo un id y su fecha.' },
  {
    table: 'storage_pending_deletions',
    why: 'Objetos cuyo borrado falló, en espera del barrido (`StorageReclaimer`): la clave, el motivo y los intentos; ningún contenido ni columna de empresa. El barrido recorre todas las empresas, así que una política por empresa le ocultaría lo que debe borrar.',
  },
  { table: 'mcp_oauth_clients', why: 'Agentes MCP registrados (RFC 7591): nombre y direcciones de retorno, sin datos de ninguna empresa.' },
];

/**
 * Identidad y tenencia: existen ANTES de que haya un inquilino, POR ENCIMA de uno, o ENTRE varios.
 *
 * Una política de inquilino sobre estas o bien no puede evaluarse —el camino de autenticación las
 * lee antes de que `app.current_organization` esté puesto— o bien contradice su razón de ser.
 * Cada una dice cuál de las dos cosas es.
 */
export const CROSS_TENANT_TABLES: readonly UnscopedTable[] = [
  { table: 'organizations', why: 'El registro de inquilinos. Acotarlo por inquilino es circular.' },


  // El plano de control (ADR-0005): POR ENCIMA de las empresas, así que una política por empresa no
  // puede describirlo. `virtex_app` lee clientes y tenants y no los escribe: lo hacen las funciones
  // del directorio, que corren como su dueño.
  { table: 'control_plane.subscriber_organizations', why: 'El cliente que contrata VIRTEX, por encima de sus empresas. Solo lectura para la aplicación.' },
  { table: 'control_plane.tenants', why: 'Dónde viven los datos de un cliente (celda, aislamiento, residencia), por encima de sus empresas. Solo lectura para la aplicación.' },
  { table: 'control_plane.organization_members', why: 'Quién administra el CONTRATO de una organización. No da acceso a los datos de ninguna empresa —eso es `user_organizations` y los roles—. Toda consulta filtra por organización o por persona.' },
  { table: 'control_plane.subscriptions', why: 'Lo que contrata cada organización: producto, plan, estado y las referencias del proveedor de pago. Se lee y se escribe por su id, por la empresa que trabaja bajo ella o por la referencia del proveedor, y un webhook no tiene inquilino. La base impide que una referencia del proveedor sirva a dos clientes.' },
  { table: 'control_plane.product_enablements', why: 'Bajo qué suscripción trabaja cada empresa, por producto. Toda consulta filtra por empresa o por suscripción, y la base comprueba al confirmar que la suscripción es de la organización de la empresa.' },
];

/**
 * A table isolated by row-level policies of its own instead of `tenant_isolation` (AUDIT-008).
 *
 * `tenant_isolation` says «a row is one company's». Some rows are not: an intercompany transaction
 * is BOTH companies', a notification is a PERSON's. Leaving those without any policy, as
 * CROSS_TENANT did, made their isolation a promise of every query ("toda consulta filtra por…");
 * a policy over the columns that say whose the row is makes it the database's.
 *
 * Declared here with the policies that must exist, so the verifier and the boot check can tell a
 * scoped table from one whose policies were dropped: RLS enabled AND forced, and every named policy
 * installed, or the build fails and production refuses to start.
 */
export interface ScopedTable {
  readonly table: string;
  /** The policies that must be installed on it, by name. */
  readonly policies: readonly string[];
  /** Whom a row is visible to, in words a reviewer can hold against the policy. */
  readonly scope: string;
  /** The migration that installs the policies. */
  readonly migration: string;
  /**
   * Later migrations that add policies of their own to the table, oldest first. Each of
   * `policies` is created, by name, by `migration` or by one of these.
   */
  readonly extendedBy?: readonly string[];
  /**
   * The policies kept for the previous version until the next one drops them, by name, with whom
   * they admit (docs/operacion/releases-y-reversion.md). Only these, `policies` and the schema
   * owner's may exist on the table: any other permissive policy would open by OR what these bound.
   */
  readonly previousVersion?: { readonly policies: readonly string[]; readonly admits: string };
  /**
   * The table's company read is installed under the name `tenant_isolation`, for SELECT only.
   * That name is how a version recognises a company's table at boot, and the previous one stops a
   * deployment over a table it does not recognise. On a table with policies of its own the name is
   * otherwise refused: there it would be the generic FOR ALL policy, and open by OR to the company
   * every write the table's own policies bound. `verify:rls` checks it reads and nothing else.
   */
  readonly companyReadNamedTenantIsolation?: true;
}

/** The generic policy of a company's table: its rows, for its company (TenantRowLevelSecurity1789002100000). */
export const TENANT_ISOLATION_POLICY = 'tenant_isolation';

/** The policy every table under row-level security carries for the schema's owner (R-14). */
export const SCHEMA_OWNER_POLICY = 'schema_owner';

/** Whom `previous_version_sessions` admits, on each of the person tables that keep it. */
const PREVIOUS_VERSION_SESSIONS =
  'Las conexiones de la versión anterior, que no declaran a su persona (session-declarations.ts): lo que su propio esquema les dejaba en esta tabla, que no tenía RLS. Ninguna conexión de esta versión, que siempre la declara y no arranca sin ella.';

/** Tables with policies of their own, one migration each (AUDIT-008). */
export const SCOPED_TABLES: readonly ScopedTable[] = [
  {
    table: 'intercompany_transactions',
    policies: ['intercompany_parties_read', 'intercompany_sender_records', 'intercompany_parties_update'],
    scope: 'Las dos empresas de la operación: la ve cualquiera de las dos; la registra el emisor; las partes no cambian.',
    migration: '1790200000000-IntercompanyTransactionsRowSecurity',
  },
  {
    table: 'organization_subsidiaries',
    policies: ['subsidiaries_within_tenant_read', 'subsidiaries_parent_links', 'subsidiaries_parent_updates'],
    scope: 'Las empresas del tenant de sus dos partes (el cliente del grupo); la crea y la edita solo la matriz.',
    migration: '1790200100000-OrganizationSubsidiariesRowSecurity',
  },
  {
    table: 'audit_logs',
    policies: [
      'audit_logs_company_trail',
      'audit_logs_company_appends',
      'audit_logs_own_events',
      'audit_logs_events_without_company',
    ],
    scope:
      'El rastro de la empresa para la empresa; un evento sin empresa (un inicio de sesión, un cambio de plataforma) solo para la persona que lo hizo, y solo lo anexa `audit_append_without_company`. Nadie lo modifica ni lo borra.',
    migration: '1790200200000-AuditLogsRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'audit_row_changes',
    policies: ['row_changes_capture', 'row_changes_capture_reads_erasures'],
    companyReadNamedTenantIsolation: true,
    scope:
      'Cada empresa lee los cambios de sus propias filas (`tenant_isolation`, solo SELECT). Solo la captura de los triggers (`virtex_audit_capture`) anexa, y solo lee de vuelta los borrados de empresa. Nadie lo modifica ni lo borra.',
    migration: '1790200300000-RowChangeAudit',
  },
  {
    table: 'notification',
    policies: [
      'notification_recipient_reads',
      'notification_recipient_updates',
      'notification_company_sends',
      'notification_own_notices',
      'notification_company_reads',
      'notification_company_settles',
    ],
    scope:
      'Su destinatario (`userId`), en la empresa de la que trata o en cualquiera si no trata de ninguna: solo él la lee y la marca. Una empresa escribe avisos de los suyos para quien sea y no los lee; una persona, solo avisos sin empresa para sí misma. Lo que la empresa hace con sus avisos en conjunto —darlos por resueltos por enlace, la fecha de su último resumen— pasa por `notification_settle_link` y `notification_last_sent`, acotadas a ella. Nadie la borra.',
    migration: '1790200400000-NotificationRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'push_subscription',
    policies: [
      'push_subscription_owner_reads',
      'push_subscription_owner_deletes',
      'push_subscription_delivery_reads',
      'push_subscription_claim_finds',
      'push_subscription_claim_releases',
      'push_subscription_claim_registers',
    ],
    scope:
      'Su persona: solo ella ve y retira sus navegadores. Se registran solo por `push_subscription_claim`, para la persona de la conexión, que mueve a ella un navegador que estaba a nombre de otra sin leer las claves de nadie. Una empresa alcanza los navegadores de sus miembros sin suspender, y de nadie más, por `push_endpoints_of`. Esa función lee `user_organizations` como `virtex_push_delivery`, así que si esa tabla recibe políticas propias necesita una para este rol.',
    migration: '1790200500000-PushSubscriptionRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'user_organizations',
    policies: [
      'memberships_own_reads',
      'memberships_company_reads',
      'memberships_company_grants',
      'memberships_company_updates',
      'memberships_company_revokes',
      'memberships_leave_finds',
      'memberships_home_joins',
    ],
    scope:
      'Su persona la ve en todas sus empresas (la autenticación las lista en la unidad de trabajo de la persona), y la empresa en la que está ve a sus miembros. Solo esa empresa concede, suspende o retira la pertenencia: aceptar una invitación escribe como la empresa que invita, y crear o vincular una empresa escribe como ella. Al retirar a alguien, `membership_leave` le dice a la empresa si la identidad sigue en otra, y nada más sobre dónde. La de la empresa de origen de cada persona la escribe la base de datos al crearla o al cambiar su casa (`users_join_home`, por `memberships_home_joins`).',
    migration: '1790200600000-MembershipRowSecurity',
    extendedBy: ['1790201900000-UserRowSecurity'],
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'organization_invitations',
    policies: [
      'invitations_company_reads',
      'invitations_company_sends',
      'invitations_company_updates',
      'invitations_addressee_reads',
      'invitations_addressee_declines',
      'invitations_people_directory',
    ],
    scope:
      'La empresa que invita la lee y la escribe: la envía, la renueva, la retira, y la acepta en su nombre, porque aceptarla concede la pertenencia y el rol en ella. Su destinatario la lee desde la empresa en la que esté actuando y la rechaza solo por `organization_invitation_decline`, que cambia la respuesta y nada más. Nadie la borra. `virtex_people_directory` lee de ellas lo que nombra a sus personas (`invitation_invitees`, `invitation_inviters`).',
    migration: '1790200900000-OrganizationInvitationRowSecurity',
    extendedBy: ['1790201900000-UserRowSecurity'],
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'legal_acceptances',
    policies: ['legal_acceptances_own_reads', 'legal_acceptances_company_reads', 'legal_acceptances_company_records'],
    scope:
      'La persona ve sus aceptaciones desde cualquier empresa. La empresa para la que se dio la lee y la registra: el alta escribe como la empresa que acaba de crear. Nadie la modifica ni la borra (la aplicación solo tiene SELECT e INSERT); se va con su persona y pierde la empresa cuando esta se borra.',
    migration: '1790201000000-LegalAcceptanceRowSecurity',
  },
  {
    table: 'roles',
    policies: ['roles_company', 'roles_platform_reads', 'roles_held_reads', 'roles_offered_reads', 'roles_directory_reads'],
    scope:
      'La empresa administra los suyos; nadie crea un rol de plataforma (`organization_id` nulo a propósito: no pertenece a ninguna empresa), que todos ven. La persona ve los que tiene en cualquier empresa (el principal se construye en su unidad de trabajo) y el que le ofrece una invitación suya. `virtex_role_of_acting_company` y `virtex_role_is_platform` responden sí o no sobre un rol, con `roles_directory_reads` como única política de su dueño.',
    migration: '1790201100000-RoleRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'user_roles',
    policies: ['user_roles_own_reads', 'user_roles_company', 'user_roles_platform_reads'],
    scope:
      'Una asignación es de la empresa cuyo rol es: ella la da y la quita, y no puede dar un rol de otra ni uno de plataforma. La persona ve las suyas en todas sus empresas. La empresa ve qué miembros suyos tienen un rol de plataforma, que vale en ella. Ninguna se edita (la aplicación no tiene UPDATE).',
    migration: '1790201200000-UserRoleRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'passkeys',
    policies: ['passkeys_own', 'passkeys_sign_in_reads'],
    scope:
      'Su persona: solo ella registra, ve, renombra y retira sus credenciales, y anota cada inicio de sesión una vez probada la credencial. Antes de que haya persona, el inicio de sesión lee una sola credencial por el id que presentó el autenticador, con `passkey_for_sign_in`: su dueño, `virtex_passkey_sign_in`, solo lee el id, la persona, la clave pública, el contador y los transportes.',
    migration: '1790201300000-PasskeyRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'verification_codes',
    policies: ['verification_codes_issued', 'verification_codes_expired_purge'],
    scope:
      'De su persona, o de una dirección o un teléfono que nadie tiene aún (el alta). La aplicación no tiene política propia: llega solo por `verification_code_issue`, `verification_code_attempt` y `verification_code_discard`, que alcanzan los códigos de un tipo de un solo dueño (la persona de la conexión, o la dirección sin persona). El intento lo cuenta la base de datos en un solo UPDATE. Su dueño, `virtex_verification_codes`, ve solo los códigos sin persona y los de la persona de la conexión, y borra los caducados hace más de una hora (`verification_codes_purge_expired`).',
    migration: '1790201400000-VerificationCodeRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'refresh_tokens',
    policies: ['refresh_tokens_own', 'refresh_tokens_registry'],
    scope:
      'De su persona: el inicio de sesión, la renovación, la lista y el cierre de una o de las demás corren como la persona que prueba el token. Lo que se pregunta de las sesiones de otro va por cuatro funciones de `virtex_session_registry`: `refresh_session_is_revoked` (si una sesión terminó; sí o no, antes de autenticar), `refresh_sessions_end_all` (cerrar todas las de una persona, para ella o para una empresa de la que es miembro), `refresh_tokens_purge` (barrer lo terminado antes de un corte que no es futuro) y `refresh_session_origin` (de dónde vino una sesión, solo para la empresa dueña de la cuenta).',
    migration: '1790201500000-RefreshTokenRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'mcp_oauth_codes',
    policies: ['mcp_oauth_codes_issued', 'mcp_oauth_codes_redeem'],
    scope:
      'De su persona en su empresa: el consentimiento se da en una petición de la empresa por la que actúa la persona, y solo para ella. El canje, sin nadie autenticado, va por `mcp_oauth_code_redeem`, que bloquea el código por su hash y lo gasta una vez, solo para su cliente, su dirección y el S256 del verificador correcto. `mcp_oauth_codes_purge_expired` borra cada hora lo caducado hace más de una hora. Su dueño, `virtex_mcp_oauth_codes`, solo lee las columnas que compara el canje.',
    migration: '1790201600000-McpOAuthCodeRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'mcp_oauth_tokens',
    policies: ['mcp_oauth_tokens_own', 'mcp_oauth_tokens_registry'],
    scope:
      'De su persona: el primer par se escribe como la persona cuyo código se canjeó, y la lista y el cierre de sus agentes conectados son peticiones de ella. Antes de autenticar, cuatro funciones de `virtex_mcp_oauth_tokens`: `mcp_oauth_token_resolve` (el token de acceso vivo de ese hash), `mcp_oauth_token_rotate` (gasta el de refresco y escribe el par nuevo en una sola sentencia, bajo bloqueo; uno gastado revoca toda la autorización), `mcp_oauth_token_revoke` (RFC 7009) y `mcp_oauth_tokens_purge_expired` (las autorizaciones cuyo último token caducó hace más de un día).',
    migration: '1790201700000-McpOAuthTokenRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'user_security',
    policies: [
      'user_security_own',
      'user_security_own_changes',
      'user_security_own_opening',
      'user_security_credentials',
      'user_security_session_registry',
    ],
    scope:
      'De su persona: la lee y la cambia ella, y nadie la borra (se va con la persona). Toda persona tiene la suya: la crea la base de datos con ella (`users_open_credential`), y la del fundador se escribe como él (`actAsCreatedPersonWithin`). Antes de autenticar, funciones de `virtex_user_credentials`: `user_sign_in_credential` (el hash y el bloqueo, nada más de la fila), `user_sign_in_failed` (cuenta un intento bajo bloqueo de fila), `user_unlock_link_issue` y `user_unlock_link_redeem`, `user_password_reset_issue` (en una petición de empresa, solo a quien tiene en ella su casa) y `user_password_reset_holder`. `refresh_sessions_end_all` sube la versión de token con su propia política.',
    migration: '1790201800000-UserSecurityRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'users',
    policies: [
      'users_own',
      'users_own_changes',
      'users_company_people',
      'users_company_home_changes',
      'users_company_arrivals',
      'users_memberships',
      'users_credentials',
      'users_session_registry',
      'users_people_directory',
    ],
    scope:
      'La persona ve su fila y la cambia mientras está activa, sin poder cambiar su estado. Una empresa ve a quienes tienen en ella su casa y a sus miembros; solo la empresa de origen crea a la persona y cambia su fila. Nadie mueve su casa escribiendo la fila (`users_home_moves_by_leaving`): la mueve, o borra a la persona cuando nadie más la tiene, `membership_leave`, bajo bloqueo de la persona. Antes de autenticar y fuera de la gente de quien lee, funciones de `virtex_people_directory`: `user_mail_recipient` (quién es una dirección y lo que un correo necesita), `user_invitation_holder` y `user_invitation_redeem`, `organization_people_names` (los nombres de la gente que la empresa ha tenido), `invitation_invitees` e `invitation_inviters`.',
    migration: '1790201900000-UserRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'organization_people',
    policies: ['organization_people_directory'],
    companyReadNamedTenantIsolation: true,
    scope:
      'La gente que cada empresa ha tenido, pasada y presente: una fila por empresa y persona que fue alguna vez de ella, escrita por la base de datos al crearse la pertenencia y desde los registros de la empresa en su migración, y que solo se va con la persona o con la empresa. Cada empresa lee la suya (`tenant_isolation`, solo SELECT); `organization_people_names` la usa para dar los nombres, y nada más, de quien firmó sus registros.',
    migration: '1790201900000-UserRowSecurity',
  },
  {
    table: 'market_waitlist',
    policies: ['market_waitlist_join'],
    scope:
      'De nadie de dentro: visitantes de países donde aún no hay producto, sin empresa ni persona. La aplicación la escribe y nunca la lee: `market_waitlist_join` apunta al visitante para su país, o renueva su idioma y su dirección si vuelve a pedirlo, y no devuelve nada. Su dueño, `virtex_market_waitlist`, inserta las cuatro columnas que da el visitante, actualiza las tres que renueva, lee solo las dos con las que se decide el conflicto y no borra. Las conexiones de esta versión no alcanzan la tabla; la lee el operador, fuera del producto.',
    migration: '1790202000000-MarketWaitlistRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
  {
    table: 'pending_registrations',
    policies: ['pending_registrations_steward'],
    scope:
      'Un alta en curso, aún sin empresa ni persona del producto: se alcanza por su id, un uuid que solo tienen quien se registra (la cookie de la transacción) y el proveedor de pago (los metadatos del checkout). Seis funciones de `virtex_pending_registrations`: abrirla con los campos del solicitante y ningún otro, anotar su checkout, reclamarla con bloqueo dentro de la transacción que la materializa (la segunda finalización espera a la primera, F-16), completarla con la empresa que produjo, registrar su fallo diciendo qué queda por deshacer, y purgar lo que ya no sirve. Las conexiones de esta versión no tienen política propia aquí. El dueño lee `external_subscription_id` de `control_plane.subscriptions` para no deshacer el cobro de una suscripción que ya tiene empresa.',
    migration: '1790202100000-PendingRegistrationRowSecurity',
    previousVersion: {
      policies: ['previous_version_sessions'],
      admits: PREVIOUS_VERSION_SESSIONS,
    },
  },
];

/** Vistas materializadas. PostgreSQL no admite RLS sobre ellas; ver `MATERIALIZED_VIEWS`. */
export interface MaterializedViewClassification {
  readonly view: string;
  /** La columna de inquilino que TODA consulta sobre ella debe filtrar. */
  readonly tenantColumn: string;
  readonly why: string;
}

/**
 * Vistas materializadas con datos de inquilino.
 *
 * PostgreSQL no aplica RLS a una vista materializada: guarda sus propias filas y las políticas de
 * las tablas base no la alcanzan. Así que estas NO pueden tener la red de seguridad que tiene todo
 * lo demás, y su aislamiento depende por completo del `WHERE` de cada consulta.
 *
 * Declararlas aquí es lo que convierte ese hecho en algo revisable en lugar de en un silencio: el
 * verificador comprueba que cada una siga existiendo con su columna de inquilino, y que no haya
 * aparecido una nueva sin que nadie lo decida.
 */
export const MATERIALIZED_VIEWS: readonly MaterializedViewClassification[] = [
  // Vacía a propósito. `analytical_report_data` era la única, y era la única parte del producto sin
  // RLS: desde AUDIT-003 el cubo es `analytical_ledger_facts`, una tabla con `tenant_isolation` que
  // la base mantiene (`1790140800000-AnalyticalLedgerFacts`). Una vista materializada nueva con
  // datos de inquilino tendría que declararse aquí, con su porqué, y el verificador lo exige.
];

/** Índice por nombre, para las comprobaciones. */
export const CLASSIFIED_TABLE_NAMES: ReadonlySet<string> = new Set([
  ...SCOPED_TABLES.map((t) => t.table),
  ...INHERITED_TENANT_TABLES.map((t) => t.table),
  ...GLOBAL_TABLES.map((t) => t.table),
  ...CROSS_TENANT_TABLES.map((t) => t.table),
]);

/**
 * Los esquemas de la aplicación. Toda tabla de cada uno se clasifica, y una tabla en un esquema que
 * no esté aquí —ni sea de PostgreSQL— falla igual que una sin clasificar: un esquema nuevo
 * (`finance` cuando un dominio se separe, 02 §9) no puede nacer fuera de la clasificación.
 *
 * Un esquema se declara una versión ANTES de que una tabla viva en él. La versión anterior también
 * se niega a arrancar ante una tabla en un esquema que no declara, y es la que vuelve a correr si
 * este despliegue se revierte (docs/operacion/releases-y-reversion.md): `audit` se declara aquí,
 * con solo el código de la captura dentro, para que la tabla del rastro pueda mudarse a él en la
 * versión siguiente.
 */
export const APPLICATION_SCHEMAS: readonly string[] = ['public', 'control_plane', 'audit'];

/** Cómo la clasificación nombra una tabla: sin esquema en `public`, `esquema.tabla` en los demás. */
export function classifiedName(schema: string, table: string): string {
  return schema === 'public' ? table : `${schema}.${table}`;
}

/** Una tabla base tal como la ve el catálogo, y si lleva la política de aislamiento. */
export interface BaseTableRow {
  readonly schema: string;
  readonly table: string;
  readonly protected: boolean;
  /** `relrowsecurity`: RLS activado. */
  readonly rls?: boolean;
  /** `relforcerowsecurity`: también para el dueño de la tabla. */
  readonly forced?: boolean;
  /** Los nombres de sus políticas. */
  readonly policies?: readonly string[];
}

/**
 * Toda tabla base fuera de los esquemas de PostgreSQL, y si lleva `tenant_isolation`.
 *
 * Del catálogo (`pg_class`) y no de `information_schema`, que solo enseña las tablas sobre las que
 * quien pregunta tiene algún privilegio: conectado como `virtex_app`, una tabla a la que no le dieron
 * acceso no aparecería, y la pregunta es precisamente qué tablas existen. Las particiones cuentan
 * (relkind `p` y sus hijas), porque PostgreSQL no hereda la política al consultar una directamente.
 */
export const BASE_TABLES_SQL = `
  SELECT n.nspname AS "schema",
         c.relname AS "table",
         EXISTS (
           SELECT 1 FROM pg_policies p
            WHERE p.schemaname = n.nspname AND p.tablename = c.relname AND p.policyname = 'tenant_isolation'
         ) AS "protected",
         c.relrowsecurity AS "rls",
         c.relforcerowsecurity AS "forced",
         ARRAY(
           SELECT p.policyname::text FROM pg_policies p
            WHERE p.schemaname = n.nspname AND p.tablename = c.relname ORDER BY 1
         ) AS "policies"
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p')
     AND c.relpersistence <> 't'
     AND n.nspname NOT IN ('pg_catalog', 'information_schema')
     AND n.nspname NOT LIKE 'pg\\_%'
   ORDER BY 1, 2`;

/** Lo que falta para que la clasificación cubra el esquema que describen `rows`. */
export interface CoverageGaps {
  /** Tablas sin política y sin clasificar, por su nombre en la clasificación. */
  readonly unclassified: string[];
  /** Tablas en un esquema que la aplicación no declara (`APPLICATION_SCHEMAS`). */
  readonly undeclaredSchemas: string[];
  /**
   * Tablas de `SCOPED_TABLES` cuyo aislamiento no rige: RLS sin activar o sin forzar, una de sus
   * políticas ausente, o una política que nadie declaró (permisiva, abriría por OR lo que las suyas
   * acotan). Cada una con el motivo, que es lo que alguien tendrá que arreglar.
   */
  readonly scopedUnenforced: string[];
}

/** Una sola idea de «cubierto», la misma para el arranque y para `verify:rls`. */
export function coverageGaps(rows: readonly BaseTableRow[], scoped: readonly ScopedTable[] = SCOPED_TABLES): CoverageGaps {
  const unclassified: string[] = [];
  const undeclaredSchemas: string[] = [];
  const scopedUnenforced: string[] = [];
  const declaredScoped = new Map(scoped.map((entry) => [entry.table, entry]));
  for (const row of rows) {
    const name = classifiedName(row.schema, row.table);
    if (!APPLICATION_SCHEMAS.includes(row.schema)) undeclaredSchemas.push(name);
    else if (!row.protected && !CLASSIFIED_TABLE_NAMES.has(name) && !declaredScoped.has(name)) unclassified.push(name);

    const entry = declaredScoped.get(name);
    if (!entry) continue;
    const required = [...entry.policies, ...(entry.companyReadNamedTenantIsolation ? [TENANT_ISOLATION_POLICY] : [])];
    const missing = required.filter((policy) => !(row.policies ?? []).includes(policy));
    const declared = new Set([...required, ...(entry.previousVersion?.policies ?? []), SCHEMA_OWNER_POLICY]);
    const undeclared = (row.policies ?? []).filter((policy) => !declared.has(policy));
    const problems = [
      row.rls ? '' : 'RLS desactivado',
      row.forced ? '' : 'RLS sin FORCE',
      missing.length ? `sin ${missing.join(', ')}` : '',
      undeclared.length ? `con ${undeclared.join(', ')}, que no declara` : '',
    ].filter(Boolean);
    if (problems.length) scopedUnenforced.push(`${name} (${problems.join('; ')})`);
  }
  return {
    unclassified: unclassified.sort(),
    undeclaredSchemas: undeclaredSchemas.sort(),
    scopedUnenforced: scopedUnenforced.sort(),
  };
}
