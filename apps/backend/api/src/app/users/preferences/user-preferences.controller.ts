import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsObject, Min } from 'class-validator';
import { USER_PREFERENCE_KEYS, type UserPreferenceKey } from '@virtex/shared/types';

import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { InModule } from '../../shared/product-scope/product-scope';
import { UserPreferencesService } from './user-preferences.service';

export class PreferenceParamsDto {
  /** One of the declared ones: this is not a store where anybody may keep anything. */
  @IsIn(USER_PREFERENCE_KEYS)
  key: UserPreferenceKey;
}

export class SavePreferenceDto {
  @IsInt()
  @Min(1)
  schemaVersion: number;

  /** The revision the client saw. 0 = it had none. */
  @IsInt()
  @Min(0)
  baseRevision: number;

  @IsObject()
  payload: Record<string, unknown>;
}

/**
 * How whoever asks has arranged their screens, in the company they are in.
 *
 * Same reasoning as `me/workspace`: the subject comes from the principal and the company from the
 * request context, so no other person's preferences can be reached, not even typed by hand.
 */
@ApiTags('Workspace')
@InModule('identidad')
@Controller('me/preferences/:key')
export class UserPreferencesController {
  constructor(private readonly preferences: UserPreferencesService) {}

  @Get()
  @AuthenticatedOnly(
    'La disposición de una pantalla de quien pregunta, en su empresa activa: el usuario sale del ' +
      'principal y la empresa del contexto de la petición, así que no hay otro sujeto posible.',
  )
  @ApiOperation({ summary: 'Una preferencia guardada, o null si la persona no la ha cambiado' })
  async read(@CurrentUser() user: AuthenticatedUser, @Param() { key }: PreferenceParamsDto) {
    return (await this.preferences.read(user.id, user.organizationId, key)) ?? null;
  }

  @Put()
  @AuthenticatedOnly(
    'Guarda la disposición de una pantalla de quien pregunta, en su empresa activa. El sujeto lo ' +
      'fija el principal: no hay preferencias ajenas alcanzables.',
  )
  @ApiOperation({
    summary: 'Guarda una preferencia',
    description: 'Devuelve `{ conflict: true, current }` con 200 cuando se guardó otra versión entremedias.',
  })
  save(@CurrentUser() user: AuthenticatedUser, @Param() { key }: PreferenceParamsDto, @Body() dto: SavePreferenceDto) {
    return this.preferences.write(user.id, user.organizationId, key, dto);
  }

  @Delete()
  @HttpCode(204)
  @AuthenticatedOnly('Devuelve una pantalla de quien pregunta a su disposición de fábrica, en su empresa activa.')
  @ApiOperation({ summary: 'Olvida una preferencia' })
  async forget(@CurrentUser() user: AuthenticatedUser, @Param() { key }: PreferenceParamsDto): Promise<void> {
    await this.preferences.forget(user.id, user.organizationId, key);
  }
}
