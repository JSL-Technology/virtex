
import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Opportunity } from '../entities/opportunity.entity';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class OpportunitiesService {
  constructor(
    @InjectTenantRepository(Opportunity)
    private readonly opportunityRepository: Repository<Opportunity>,
  ) {}

  findAll(organizationId: string): Promise<Opportunity[]> {
    return this.opportunityRepository.find({ where: { organizationId }, relations: ['customer'] });
  }
}