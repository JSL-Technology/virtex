import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { AccountChoice, ChoicePage } from '@virtex/shared/types';
import { Repository } from 'typeorm';

import { choicePage } from '../common/database/choices';
import { accountServes } from '../contracts/accounting/account-purposes';
import type { AccountChoicesQueryDto } from './dto/account-choices.dto';
import { Account } from './entities/account.entity';

/** The accounts a field offers for what they are wanted for, by code. */
@Injectable()
export class AccountChoicesService {
  constructor(@InjectRepository(Account) private readonly accounts: Repository<Account>) {}

  page(organizationId: string, asked: AccountChoicesQueryDto): Promise<ChoicePage<AccountChoice>> {
    const query = this.accounts
      .createQueryBuilder('account')
      .select(['account.id', 'account.code', 'account.name', 'account.type', 'account.currency'])
      .where('account.organizationId = :organizationId', { organizationId });
    if (asked.types?.length) query.andWhere('account.type IN (:...types)', { types: asked.types });
    if (asked.currency) query.andWhere('(account.currency IS NULL OR account.currency = :currency)', { currency: asked.currency });
    if (asked.role) query.andWhere('account.systemRole = :role', { role: asked.role });
    return choicePage(
      query,
      asked,
      {
        serves: accountServes('account', asked.purpose),
        // By the name in any language, and by the name alone: over the text of the whole column,
        // «es» and «en» matched every account, because they are its keys.
        matches: `(account.code ILIKE :term OR EXISTS (SELECT 1 FROM jsonb_each_text(account."name") AS said WHERE said.value ILIKE :term))`,
        order: ['account.code'],
      },
      ({ id, code, name, type, currency }) => ({ id, code, name, type, currency: currency ?? null }),
    );
  }
}
