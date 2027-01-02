import { Test, TestingModule } from '@nestjs/testing';
import { tenantRepositoryToken, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { ChartOfAccountsService } from './chart-of-accounts.service';
import { Account } from './entities/account.entity';
import { JournalEntryLine } from '../journal-entries/entities/journal-entry-line.entity';
import { AccountHistory } from './entities/account-history.entity';
import { DataSource } from 'typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { AuditTrailService } from '../audit/audit.service';
import { JournalQueryService } from '../journal-entries/services/journal-query.service';
import { AccountSegmentDefinition } from './entities/account-segment-definition.entity';
import { BadRequestException } from '@nestjs/common';
import { expectLocalizedError } from '../i18n/testing/expect-localized-error';

describe('ChartOfAccountsService - Segment Mismatch', () => {
  let service: ChartOfAccountsService;
  let manager: any;

  beforeEach(async () => {
    manager = {
      find: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        having: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
      create: jest.fn(),
      save: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChartOfAccountsService,
        { provide: tenantRepositoryToken(Account), useValue: {} },
        { provide: tenantRepositoryToken(JournalEntryLine), useValue: {} },
        { provide: tenantRepositoryToken(AccountHistory), useValue: {} },
        { provide: TenantUnitOfWork, useValue: { manager } },
        { provide: AuditTrailService, useValue: {} },
        // `JournalQueryService` entró en la firma cuando se creó la superficie de lectura de
        // asientos (B-03/B-04). Un doble vacío basta: esta prueba es sobre la validación de
        // segmentos y no llega a consultar asientos.
        { provide: JournalQueryService, useValue: {} },
        { provide: getQueueToken('account-jobs'), useValue: {} },
      ],
    }).compile();

    service = module.get<ChartOfAccountsService>(ChartOfAccountsService);
  });

  it('should throw BadRequestException if number of segments mismatch', async () => {
    const orgId = 'org-1';
    const segmentDefinitions = [
      { id: '1', name: 'N1', length: 1, order: 0 },
      { id: '2', name: 'N2', length: 2, order: 1 },
    ];

    manager.find.mockResolvedValue(segmentDefinitions);

    const createDto: any = {
      code: '1-10-05', // 3 segments
      segments: ['1', '10', '05'],
      name: 'Test Account',
      type: 'ASSET',
      category: 'CASH',
      nature: 'DEBIT',
    };

    await expect(service.createInTransaction(createDto, orgId, manager))
      .rejects.toThrow(BadRequestException);

    // The counts are what this test is about, and they now travel as parameters rather than
    // being baked into a Spanish sentence — so the assertion survives translation and still
    // proves the message would say "3" and "2".
    await expectLocalizedError(
      service.createInTransaction(createDto, orgId, manager),
      'chart_of_accounts.number_segments_supplied_length_does_not',
      { length: 3, length2: 2 },
    );
  });
});
