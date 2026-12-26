import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { isDevLikeEnvironment } from '../../config/environment';
import { DECLARES_PERSON_SETTING, DECLARES_PERSON_SQL } from '../../common/database/session-declarations';
import { BASE_TABLES_SQL, BaseTableRow, coverageGaps } from './tenant-table-classification';

/**
 * Comprueba al arrancar que el aislamiento por empresa RIGE de verdad, y se niega a servir si no.
 *
 * ## Por qué esto aborta ahora
 *
 * Antes solo lo decía. El razonamiento escrito aquí era que «hay despliegues legítimos en los que
 * el rol todavía no existe —el primero, antes de la migración que lo crea— y un ERP que no arranca
 * es peor que uno que avisa».
 *
 * La primera mitad sigue siendo cierta y está resuelta abajo: el arranque sin políticas instaladas
 * es exactamente el caso del primer despliegue, y ese sigue permitido, porque las migraciones aún
 * no han corrido. La segunda mitad no se sostiene, y el propio comentario que la acompañaba
 * explicaba por qué: la configuración sin aislamiento «es INDISTINGUIBLE de la correcta desde
 * dentro. Todo funciona, las pruebas pasan, las políticas están en la base, y nadie se entera
 * hasta que alguien ve datos de otra empresa».
 *
 * Un control cuya activación depende de que alguien lea una línea de log es un control opcional. Y
 * un ERP que no arranca es peor que uno que avisa solo mientras el aviso no sea «estoy sirviendo
 * la contabilidad de tus clientes sin separarla».
 *
 * ## Qué se comprueba, exactamente
 *
 * No «¿soy el dueño?», que era la pregunta anterior y dejó de ser la correcta en cuanto las
 * políticas pasaron a `FORCE ROW LEVEL SECURITY`. La pregunta es si las políticas se aplican A
 * ESTA CONEXIÓN, que es falsa en tres casos distintos:
 *
 *  1. el rol es superusuario, o tiene `BYPASSRLS` — las salta siempre, por definición;
 *  2. el rol posee tablas con política — el dueño está exento si el `FORCE` no está puesto, y lo
 *     está también donde lleva la política propia con la que mantiene el esquema sin ser
 *     superusuario (`virtex_let_owner_maintain`);
 *  3. no hay políticas.
 *
 * Los tres se informan por separado, porque el remedio de cada uno es distinto.
 *
 * ## Dónde no aborta
 *
 * En desarrollo y en pruebas, donde la base suele ser un contenedor con el superusuario `postgres`
 * y exigir el rol acotado convertiría un `docker run postgres` en media tarde de configuración. El
 * aviso se mantiene, y `verify:rls-runtime` prueba el aislamiento de verdad en CI, conectando como
 * `virtex_app`.
 */
@Injectable()
export class TenantIsolationCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(TenantIsolationCheck.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /**
   * Instaladas no es lo mismo que suficientes.
   *
   * La consulta de `onApplicationBootstrap` cuenta políticas. Contarlas no dice nada sobre si
   * cubren lo que tienen que cubrir: con UNA política de ciento veintiocho tablas de inquilino, el
   * arranque informaba `tenant_isolation_enforcing` y seguía sirviendo.
   *
   * La cobertura se comprobaba solo en CI (`verify:rls`), es decir, contra el esquema de CI. El
   * esquema donde están los datos de los clientes es este, y es el que puede divergir: una
   * migración que no corrió, un `DROP POLICY` manual durante una incidencia, una restauración
   * desde un volcado que no arrastró las políticas. Preguntarlo aquí es preguntarlo donde importa.
   *
   * La clasificación es la misma que usa el verificador —un solo fichero, `tenant-table-classification.ts`—
   * para que no haya dos ideas distintas de qué cuenta como cubierto.
   */
  private async assertCoverage(user: string): Promise<void> {
    // Every schema the application owns, not only `public`: the control plane lives in its own, and
    // a table in a schema nobody declared is as uncovered as one nobody classified.
    const rows: BaseTableRow[] = await this.dataSource.query(BASE_TABLES_SQL);
    const { unclassified, undeclaredSchemas, scopedUnenforced } = coverageGaps(rows);

    if (!unclassified.length && !undeclaredSchemas.length && !scopedUnenforced.length) return;

    const detail = [
      unclassified.length
        ? `${unclassified.length} tabla(s) sin política de aislamiento y sin clasificar: ${unclassified.join(', ')}.`
        : '',
      undeclaredSchemas.length
        ? `${undeclaredSchemas.length} tabla(s) en un esquema que la aplicación no declara: ${undeclaredSchemas.join(', ')}.`
        : '',
      // Una tabla con políticas propias (AUDIT-008) a la que le falta alguna, o sin FORCE, está tan
      // descubierta como una sin clasificar: lo que la protegía ya no rige.
      scopedUnenforced.length
        ? `${scopedUnenforced.length} tabla(s) con políticas propias que no rigen: ${scopedUnenforced.join(', ')}.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (isDevLikeEnvironment()) {
      this.logger.warn(
        { event: 'tenant_isolation_coverage_incomplete_dev', user, unclassified, undeclaredSchemas, scopedUnenforced },
        `${detail} Se tolera en desarrollo; en un despliegue el arranque se detiene.`,
      );
      return;
    }

    this.logger.error(
      { event: 'tenant_isolation_coverage_incomplete', user, unclassified, undeclaredSchemas, scopedUnenforced },
      `FATAL: ${detail}`,
    );

    throw new Error(
      `FATAL: tenant isolation does not cover the whole schema. ${detail} ` +
        `Either the migrations have not all run, or the table or the schema is new: classify the ` +
        `table in shared/tenancy/tenant-table-classification.ts (and declare its schema in ` +
        `APPLICATION_SCHEMAS), giving it a policy if it holds tenant data.`,
    );
  }

  /**
   * Que esta conexión dice lo que es: una de esta versión, que declara a su persona.
   *
   * Las políticas de persona tratan a una conexión que no lo dice como a la versión anterior, y le
   * dan las garantías de esa versión en las tablas de persona (`session-declarations.ts`). Una de
   * esta versión que no lo dijera —un intermediario que descartase los parámetros de arranque—
   * quedaría con ellas sin que nada fallara. Por eso aquí no hay tolerancia de desarrollo: la
   * declaración no depende del entorno sino de la configuración de la conexión, que es la misma en
   * todos, y si no llega, no se sirve.
   */
  private async assertDeclaresPerson(): Promise<void> {
    const [row] = (await this.dataSource.query(DECLARES_PERSON_SQL)) as Array<{ declares: boolean }>;
    if (row?.declares) return;
    this.logger.error(
      { event: 'session_declaration_missing', setting: DECLARES_PERSON_SETTING },
      `FATAL: la conexión no declara ${DECLARES_PERSON_SETTING}: las políticas de persona la tratarían como a la versión anterior.`,
    );
    throw new Error(
      `FATAL: this connection does not carry ${DECLARES_PERSON_SETTING}=on, so the person policies would ` +
        `hold it to the previous version's guarantees. It is sent as a startup parameter ` +
        `(sessionStartupOptions): something between the application and PostgreSQL dropped it.`,
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.dataSource.options.type !== 'postgres') return;

    await this.assertDeclaresPerson();

    let row: {
      user: string;
      bypasses: boolean;
      policies: number;
      exempt: number;
    };

    try {
      [row] = (await this.dataSource.query(`
        SELECT
          current_user AS "user",
          -- Un superusuario y un rol con BYPASSRLS saltan las políticas SIEMPRE, con FORCE o sin
          -- él. No es un fallo de configuración necesariamente —una conexión de mantenimiento lo
          -- necesita— pero sí es incompatible con servir peticiones.
          COALESCE(
            (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user),
            false
          ) AS "bypasses",
          (SELECT count(*)::int FROM pg_policies
            WHERE schemaname = 'public' AND policyname = 'tenant_isolation') AS "policies",
          -- Tablas con política que este rol POSEE y en las que está exento: sin el FORCE, o con
          -- la política que lo deja verlo todo para mantener el esquema.
          (SELECT count(*)::int
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
             JOIN pg_policies p ON p.tablename = c.relname AND p.policyname = 'tenant_isolation'
            WHERE pg_get_userbyid(c.relowner) = current_user
              AND (NOT c.relforcerowsecurity
                   OR EXISTS (SELECT 1 FROM pg_policy o
                               WHERE o.polrelid = c.oid AND o.polname = 'schema_owner' AND c.relowner = ANY (o.polroles)))
          ) AS "exempt"
      `)) as [typeof row];
    } catch (error) {
      // No poder comprobarlo no es lo mismo que comprobar que está mal, pero tampoco es comprobar
      // que está bien, y esta comprobación existe precisamente para no servir datos de clientes
      // sin saberlo. Antes se registraba un aviso y se seguía: un rol sin permiso para leer
      // `pg_roles` o `pg_policies` —exactamente la clase de rol mal configurado que se busca—
      // desactivaba el control entero. Fuera de desarrollo, el arranque se detiene.
      const message = (error as Error).message;
      if (isDevLikeEnvironment()) {
        this.logger.warn(
          { event: 'tenant_isolation_check_failed_dev', error: message },
          'No se pudo comprobar si el aislamiento por empresa está en vigor. Se tolera en desarrollo.',
        );
        return;
      }
      this.logger.error(
        { event: 'tenant_isolation_check_failed', error: message },
        'FATAL: no se pudo comprobar si el aislamiento por empresa está en vigor.',
      );
      throw new Error(
        `FATAL: could not verify that tenant isolation applies to this connection (${message}). ` +
          'The application does not serve requests without that proof.',
      );
    }

    if (row.policies === 0) {
      // Cero políticas es el caso PEOR de los tres, y era el único que no impedía servir.
      //
      // El motivo declarado —«el primer despliegue, antes de que las migraciones hayan corrido»—
      // es legítimo y sigue atendido, pero como una puerta que alguien abre a propósito y no como
      // el comportamiento por defecto. Tal como estaba, una base sin aislamiento ninguno arrancaba
      // con un `logger.error` que nadie lee, mientras que los dos casos PARCIALES (superusuario,
      // FORCE ausente) sí abortaban. La gravedad iba justo al revés que la consecuencia.
      //
      // Y el propio fichero explica por qué eso importa: esa configuración «es INDISTINGUIBLE de
      // la correcta desde dentro. Todo funciona […] y nadie se entera hasta que alguien ve datos
      // de otra empresa».
      const bootstrapping =
        this.config.get<boolean>('DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP') === true;

      if (isDevLikeEnvironment() || bootstrapping) {
        this.logger.error(
          { event: 'tenant_isolation_absent', user: row.user, bootstrapping },
          'No hay políticas de aislamiento por empresa en la base de datos. El aislamiento ' +
            'depende por completo del filtro de cada consulta. Ejecuta las migraciones.',
        );
        return;
      }

      this.logger.error(
        { event: 'tenant_isolation_absent_fatal', user: row.user },
        'FATAL: no hay ninguna política de aislamiento por empresa en la base de datos.',
      );

      throw new Error(
        'FATAL: tenant isolation is not installed at all (0 policies). Run the migrations. ' +
          'If this really is the first deploy against an empty database, set ' +
          'DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP=true for that one boot and remove it afterwards.',
      );
    }

    // Instaladas no es lo mismo que suficientes.
    //
    // La consulta de arriba cuenta políticas; no las compara contra las tablas que deberían
    // tenerlas. Con UNA política de ciento veinte tablas de inquilino, el arranque informaba
    // `tenant_isolation_enforcing` y seguía adelante. La cobertura se comprobaba solo en CI
    // (`verify:rls`), es decir, contra el esquema de CI y no contra el de este despliegue —
    // que es donde están los datos de los clientes.
    await this.assertCoverage(row.user);

    const problems: string[] = [];
    if (row.bypasses) {
      problems.push(
        `el rol "${row.user}" es superusuario o tiene BYPASSRLS, así que ninguna política le aplica`,
      );
    }
    if (row.exempt > 0) {
      problems.push(
        `el rol "${row.user}" posee ${row.exempt} tabla(s) con política, y como dueño está exento de ella`,
      );
    }

    if (!problems.length) {
      this.logger.log(
        { event: 'tenant_isolation_enforcing', user: row.user, policies: row.policies },
        `Aislamiento por empresa en vigor: ${row.policies} políticas rigen para "${row.user}".`,
      );
      return;
    }

    const remedy =
      'Conecta la aplicación como el rol `virtex_app` (DB_USERNAME), que no posee ninguna tabla ' +
      'ni tiene BYPASSRLS, y deja el rol privilegiado solo para las migraciones ' +
      '(DB_MIGRATION_USERNAME). Si faltan los FORCE, ejecuta las migraciones.';

    if (isDevLikeEnvironment()) {
      // En desarrollo la base suele ser un contenedor con el superusuario por defecto, y exigir
      // el rol acotado convertiría «docker run postgres» en una tarde de configuración.
      this.logger.warn(
        {
          event: 'tenant_isolation_not_enforcing_dev',
          user: row.user,
          policies: row.policies,
          problems,
        },
        `Las ${row.policies} políticas de aislamiento NO rigen para esta conexión: ` +
          `${problems.join('; ')}. Se tolera en desarrollo. ${remedy}`,
      );
      return;
    }

    // Fuera de desarrollo esto no es un aviso: es la diferencia entre separar la contabilidad de
    // cada cliente y no separarla, y no se distingue desde dentro.
    this.logger.error(
      {
        event: 'tenant_isolation_not_enforcing',
        user: row.user,
        policies: row.policies,
        problems,
      },
      `FATAL: las ${row.policies} políticas de aislamiento por empresa NO rigen para esta ` +
        `conexión: ${problems.join('; ')}.`,
    );

    throw new Error(
      `FATAL: tenant isolation is installed but does not apply to this connection ` +
        `(${problems.join('; ')}). ${remedy}`,
    );
  }
}
