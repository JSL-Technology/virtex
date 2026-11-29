import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PRODUCT_CODES, ProductCode, ProductLifecycle, isProductCode } from '@virtex/shared/types';
import { cellDeployments } from '../../config/product-deployments';
import { isDevLikeEnvironment } from '../../config/environment';
import { PRODUCT_DEFINITIONS } from './product-definitions';
import { SHARED_CAPABILITIES } from './shared-capabilities';

/** A product as the control plane records it. */
export interface CatalogueEntry {
  readonly code: ProductCode;
  readonly lifecycle: ProductLifecycle;
}

/**
 * The product catalogue: what each product is (code, shared with the client), where it is in its
 * life (the control plane) and where this cell serves it (its configuration).
 *
 * Three sources that must agree. At boot it checks that they do and refuses to serve otherwise
 * (in development it says so and goes on):
 * - a product the code knows and the control plane does not, or the reverse, is a migration that
 *   did not run or a code that ran ahead of it;
 * - a product generally available while a shared capability it requires is not
 *   (`PRODUCT_DEFINITIONS`, `SHARED_CAPABILITIES`) is a product sold ahead of what it needs
 *   (innegociables 8 and 10);
 * - a cell configured with a code the control plane does not have is a deployment in the wrong
 *   place.
 */
@Injectable()
export class ProductCatalogService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProductCatalogService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /** This cell's code in `control_plane.cells`. */
  cellCode(): string {
    return this.config.get<string>('CELL_CODE') ?? 'primary';
  }

  /** Every product this cell serves and its address: the ERP at `FRONTEND_URL`, the rest from `PRODUCT_URLS`. */
  deployments(): ReadonlyMap<ProductCode, string> {
    return cellDeployments(this.config.getOrThrow<string>('FRONTEND_URL'), this.config.get<string>('PRODUCT_URLS'));
  }

  /** The catalogue as the control plane records it, in catalogue order. A code it does not know is left out. */
  async entries(): Promise<CatalogueEntry[]> {
    const rows: Array<{ code: string; lifecycle: ProductLifecycle }> = await this.dataSource.query(
      `SELECT "code", "lifecycle" FROM "control_plane"."products"`,
    );
    const byCode = new Map(rows.filter((row) => isProductCode(row.code)).map((row) => [row.code as ProductCode, row.lifecycle]));
    return PRODUCT_CODES.filter((code) => byCode.has(code)).map((code) => ({ code, lifecycle: byCode.get(code) as ProductLifecycle }));
  }

  /** Where code, configuration and control plane disagree, in words; nothing when they agree. */
  async inconsistencies(): Promise<string[]> {
    const problems: string[] = [];
    const rows: Array<{ code: string; lifecycle: ProductLifecycle }> = await this.dataSource.query(
      `SELECT "code", "lifecycle" FROM "control_plane"."products"`,
    );
    const recorded = new Set(rows.map((row) => row.code));
    const missing = PRODUCT_CODES.filter((code) => !recorded.has(code));
    const unknown = [...recorded].filter((code) => !isProductCode(code)).sort();
    if (missing.length) problems.push(`the control plane does not record ${missing.join(', ')}`);
    if (unknown.length) problems.push(`the control plane records ${unknown.join(', ')}, which the code does not know`);
    for (const code of PRODUCT_CODES.filter((known) => rows.some((row) => row.code === known && row.lifecycle === 'ga'))) {
      const unmet = PRODUCT_DEFINITIONS[code].requires.filter((capability) => SHARED_CAPABILITIES[capability].status !== 'available');
      if (unmet.length) {
        problems.push(`${code} is generally available but requires ${unmet.join(', ')}, which the platform does not have yet`);
      }
    }

    const [cell] = await this.dataSource.query(`SELECT "status" FROM "control_plane"."cells" WHERE "code" = $1`, [this.cellCode()]);
    if (!cell) problems.push(`this deployment is configured as cell "${this.cellCode()}", which the control plane does not have`);
    return problems;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.dataSource.options.type !== 'postgres') return;
    let problems: string[];
    try {
      problems = await this.inconsistencies();
    } catch (error) {
      problems = [`the catalogue could not be read: ${(error as Error).message}`];
    }
    if (!problems.length) return;

    const detail = `Product catalogue inconsistent: ${problems.join('; ')}.`;
    if (isDevLikeEnvironment()) {
      this.logger.warn({ event: 'product_catalogue_inconsistent_dev', problems }, `${detail} Tolerated in development.`);
      return;
    }
    this.logger.error({ event: 'product_catalogue_inconsistent', problems }, `FATAL: ${detail}`);
    throw new Error(`FATAL: ${detail} Run the migrations, or fix CELL_CODE and PRODUCT_URLS.`);
  }
}
