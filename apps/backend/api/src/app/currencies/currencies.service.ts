import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Currency } from './entities/currency.entity';
import { CreateCurrencyDto } from './dto/create-currency.dto';
import { UpdateCurrencyDto } from './dto/update-currency.dto';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class CurrenciesService {
  constructor(
    @InjectTenantRepository(Currency)
    private readonly currencyRepository: Repository<Currency>,
  ) {}

  create(createCurrencyDto: CreateCurrencyDto) {
    const currency = this.currencyRepository.create(createCurrencyDto);
    return this.currencyRepository.save(currency);
  }

  findAll() {
    return this.currencyRepository.find({ order: { name: 'ASC' } });
  }

  findOne(id: string) {
    // tenant-scope-guard-allow: `currency` es el catálogo ISO 4217, compartido a propósito.
    return this.currencyRepository.findOneBy({ id });
  }

  update(id: string, updateCurrencyDto: UpdateCurrencyDto) {
    return this.currencyRepository.update(id, updateCurrencyDto);
  }

  remove(id: string) {
    return this.currencyRepository.softDelete(id);
  }
}