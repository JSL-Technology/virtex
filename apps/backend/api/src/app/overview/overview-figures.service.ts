import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { OverviewFigure, OverviewFigureId } from '@virtex/shared/types';
import { OVERVIEW_FIGURES } from '@virtex/shared/types';
import { hasPermission } from '@virtex/shared/util-auth';

import { HeadlineFiguresService } from '../dashboard/headline-figures.service';
import { findOrganizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import type { Viewer } from '../shared/viewer';
import { PERMISSIONS, type Permission } from '../shared/permissions';

/** The documents each figure is made of: whoever may read them all may read their sum. */
const PERMISSION_OF: Record<OverviewFigureId, Permission> = {
  SALES_TODAY: PERMISSIONS.INVOICES_VIEW,
  RECEIVABLES: PERMISSIONS.INVOICES_VIEW,
  LOW_STOCK: PERMISSIONS.PRODUCTS_VIEW,
  CUSTOMERS: PERMISSIONS.CUSTOMERS_VIEW,
};

/**
 * The home page's figures, each one for who may read the documents behind it.
 *
 * The page embedded the whole business dashboard, whose every endpoint asks for `dashboard:view`:
 * somebody without it — a salesperson, the default member — opened their home page to a dozen
 * rejected calls and empty cards. These are the same numbers, worked out by the same service, but
 * asked one by one and within the person's branches: a salesperson sees what their branch sold
 * today without being handed the company's margins.
 */
@Injectable()
export class OverviewFiguresService {
  constructor(
    private readonly headline: HeadlineFiguresService,
    private readonly dataSource: DataSource,
  ) {}

  async list(viewer: Viewer): Promise<OverviewFigure[]> {
    const theirs = OVERVIEW_FIGURES.filter((id) => hasPermission([...viewer.permissions], [PERMISSION_OF[id]]));
    if (theirs.length === 0) return [];
    // Null while the company has not chosen its books currency: the figure is printed bare, and the
    // home page of a company that is still being set up opens.
    const currencyCode = await findOrganizationBaseCurrency(this.dataSource.manager, viewer.organizationId);
    return Promise.all(theirs.map((id) => this.figure(id, viewer, currencyCode)));
  }

  private async figure(id: OverviewFigureId, viewer: Viewer, currencyCode: string | null): Promise<OverviewFigure> {
    const { organizationId, branches } = viewer;
    switch (id) {
      case 'SALES_TODAY': {
        const { today, change } = await this.headline.sales(organizationId, branches);
        return { id, value: today, currencyCode, change, detail: null };
      }
      case 'RECEIVABLES': {
        const { amount, count } = await this.headline.receivables(organizationId, branches);
        return { id, value: amount, currencyCode, change: null, detail: count };
      }
      case 'LOW_STOCK': {
        const { low, out } = await this.headline.stock(organizationId);
        return { id, value: low, currencyCode: null, change: null, detail: out };
      }
      case 'CUSTOMERS': {
        const { active, change } = await this.headline.customers(organizationId);
        return { id, value: active, currencyCode: null, change, detail: null };
      }
    }
  }
}
