import { IsString, Matches } from 'class-validator';

export class FiscalArchiveQueryDto {
  /** The month (`2026-12`) or the year (`2026`) to download. */
  @IsString()
  @Matches(/^20\d{2}(-(0[1-9]|1[0-2]))?$/)
  period: string;
}
