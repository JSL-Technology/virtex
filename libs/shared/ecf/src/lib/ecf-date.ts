import { dateFromDayFirst, dayFirstOf } from '@virtex/shared/formats';

const MOMENT = /^(\S{10}) ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

/** A date as the schemas of the DGII write one: `14-09-2026`, two digits each, a day that exists. */
export function isEcfDate(value: string | null | undefined): boolean {
  const date = dateFromDayFirst(value);
  return date !== null && dayFirstOf(date) === value;
}

/** A date and a time as those schemas write them: `14-09-2026 20:30:05`. */
export function isEcfMoment(value: string | null | undefined): boolean {
  return isEcfDate(MOMENT.exec(value ?? '')?.[1]);
}
