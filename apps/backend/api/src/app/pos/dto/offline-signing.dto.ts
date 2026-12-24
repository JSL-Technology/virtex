import { ArrayMaxSize, ArrayMinSize, IsArray, IsBase64, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { OFFLINE_POLICY_LIMITS } from '../entities/pos-offline-policy.entity';

const LIMITS = OFFLINE_POLICY_LIMITS;

/** What the company decides about its tills selling without the server. Always stated whole. */
export class SaveOfflinePolicyDto {
  @IsBoolean()
  signingEnabled: boolean;

  @IsInt()
  @Min(LIMITS.leaseHours.min, { message: 'validation.constraints.min|{"min":1}' })
  @Max(LIMITS.leaseHours.max, { message: 'validation.constraints.max|{"max":168}' })
  leaseHours: number;

  @IsInt()
  @Min(LIMITS.consumerReserve.min, { message: 'validation.constraints.min|{"min":0}' })
  @Max(LIMITS.consumerReserve.max, { message: 'validation.constraints.max|{"max":1000}' })
  consumerReserve: number;

  @IsInt()
  @Min(LIMITS.taxpayerReserve.min, { message: 'validation.constraints.min|{"min":0}' })
  @Max(LIMITS.taxpayerReserve.max, { message: 'validation.constraints.max|{"max":500}' })
  taxpayerReserve: number;

  @IsInt()
  @Min(LIMITS.paperReserve.min, { message: 'validation.constraints.min|{"min":0}' })
  @Max(LIMITS.paperReserve.max, { message: 'validation.constraints.max|{"max":500}' })
  paperReserve: number;
}

/** A device asking to be let sign for its terminal, by the public key it made for itself. */
export class RequestSigningDeviceDto {
  @IsString()
  @MinLength(1, { message: 'validation.constraints.min_length|{"min":1}' })
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  label?: string;

  /** SubjectPublicKeyInfo, DER, base64. Checked in full by `OfflineSigningKitService.inspectDeviceKey`. */
  @IsString()
  @IsBase64()
  @MaxLength(1200, { message: 'validation.constraints.max_length|{"max":1200}' })
  publicKey: string;
}

/** Authorise the device whose code was compared: the whole fingerprint that code came from. */
export class AuthorizeSigningDeviceDto {
  @IsString()
  @Matches(/^[0-9a-f]{64}$/, { message: 'validation.constraints.matches' })
  fingerprint: string;
}

export class RevokeSigningDeviceDto {
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  reason: string;
}

/** The device and terminal a till says it is; what it receives only that device can open. */
export class OfflineSigningKitDto {
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  @IsUUID('all', { message: 'validation.constraints.is_uuid' })
  deviceId: string;
}

/** Numbers a till gives back: it has erased them and rang no sale with them. */
export class ReleaseOfflineNumbersDto {
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(2000, { message: 'validation.constraints.array_max_size|{"max":2000}' })
  @Matches(/^[A-Z0-9]{1,19}$/, { each: true, message: 'validation.constraints.matches' })
  fiscalNumbers: string[];
}
