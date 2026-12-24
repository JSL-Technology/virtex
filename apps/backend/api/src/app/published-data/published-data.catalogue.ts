import { Injectable } from '@nestjs/common';
import { NotFoundError } from '../i18n/localized.exception';
import { marketDatasets } from '../markets';
import { type PublishedDataOwner, PublishedDataRegistry } from '../contracts/published-data/published-data.contract';

/** Every dataset the platform keeps: the ones the markets declare and the ones a module registered. */
@Injectable()
export class PublishedDataCatalogue {
  constructor(private readonly registry: PublishedDataRegistry) {}

  all(): PublishedDataOwner[] {
    const owners: PublishedDataOwner[] = [
      ...marketDatasets().map((dataset) => ({ dataset })),
      ...this.registry.all(),
    ];
    return owners.sort((a, b) => (a.dataset.definition.key < b.dataset.definition.key ? -1 : 1));
  }

  find(key: string): PublishedDataOwner | null {
    return this.all().find((owner) => owner.dataset.definition.key === key) ?? null;
  }

  require(key: string): PublishedDataOwner {
    const owner = this.find(key);
    if (!owner) throw new NotFoundError('published_data.dataset_not_found');
    return owner;
  }
}
