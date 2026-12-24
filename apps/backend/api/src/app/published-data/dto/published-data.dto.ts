import { Type } from 'class-transformer';
import { IsDateString, IsNotEmpty, IsObject, IsOptional, IsString, IsUrl, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import type { PublishedContent } from '../../markets';

export class PublishedSourceDto {
  @IsString()
  @IsNotEmpty({ message: 'published_data.source_title_required' })
  @MaxLength(300, { message: 'validation.constraints.max_length|{"max":300}' })
  title: string;

  /** The official page or file, so whoever approves opens the same one. */
  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true }, { message: 'published_data.source_url_invalid' })
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  url?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  legalBasis?: string | null;

  @IsOptional()
  @IsDateString({ strict: true })
  publishedOn?: string | null;
}

/** The rows of each table. Their shape is the dataset's own: `published-data` checks every cell against it. */
export class CheckPublishedContentDto {
  @IsObject({ message: 'published_data.content_required' })
  content: PublishedContent;
}

export class ProposePublishedDataDto extends CheckPublishedContentDto {
  @ValidateNested()
  @Type(() => PublishedSourceDto)
  @IsNotEmpty({ message: 'published_data.source_title_required' })
  source: PublishedSourceDto;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  note?: string | null;
}

export class AdoptPublishedDataDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  note?: string | null;
}

export class ConfirmPublishedDataDto {
  /** The last day the check is good for: at most thirteen months from today. */
  @IsDateString({ strict: true })
  until: string;

  /** The version that was looked at, so nobody confirms one that was replaced meanwhile. */
  @IsOptional()
  @IsUUID()
  versionId?: string | null;

  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true }, { message: 'published_data.source_url_invalid' })
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  sourceUrl?: string | null;

  @IsString()
  @MinLength(10, { message: 'published_data.reason_required' })
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  note: string;
}

export class PublishedDataDecisionDto {
  @IsString()
  @MinLength(10, { message: 'published_data.reason_required' })
  @MaxLength(1000, { message: 'validation.constraints.max_length|{"max":1000}' })
  reason: string;
}
