import { Global, Injectable, Module } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OrganizationClock } from '../contracts/organization-clock/organization-clock.contract';
import { organizationTimeZoneOf, organizationToday } from './contracts/fiscal-today.contract';

/** The company's date, from its time zone (or its country's), as Identity keeps them. */
@Injectable()
export class OrganizationCalendarClock implements OrganizationClock {
  today(manager: EntityManager, organizationId: string): Promise<string> {
    return organizationToday(manager, organizationId);
  }

  timeZone(manager: EntityManager, organizationId: string): Promise<string> {
    return organizationTimeZoneOf(manager, organizationId);
  }
}

/** Binds `OrganizationClock` for the whole application: the platform reads the date through it. */
@Global()
@Module({
  providers: [{ provide: OrganizationClock, useClass: OrganizationCalendarClock }],
  exports: [OrganizationClock],
})
export class OrganizationClockModule {}
