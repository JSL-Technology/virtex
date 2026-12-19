import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Which till asks for the catalogue: its stock is that of the warehouse its sales leave from (INV-07). */
export class PosCatalogueQueryDto {
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  @IsOptional()
  terminalId?: string;
}
