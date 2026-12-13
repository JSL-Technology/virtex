import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';

/**
 * Data keys from a key management service, for the vault's `kms` keys (audit 2026-12-13, A-06).
 *
 * The vault seals each record with its own 256-bit data key; this port obtains that key wrapped by
 * the KMS key, and unwraps it again to open the record. The certificate never travels to KMS — only
 * 32 bytes per record do — and opening it needs the key's policy to allow this process to decrypt.
 *
 * The encryption context binds every data key to its purpose: a blob wrapped for a signing
 * certificate does not unwrap as anything else, and the purpose appears in the KMS audit trail.
 */
export interface SigningDataKeys {
  generate(keyArn: string): Promise<{ plaintext: Buffer; wrapped: Buffer }>;
  unwrap(keyArn: string, wrapped: Buffer): Promise<Buffer>;
}

/** The injection token of the port; `AwsKmsSigningDataKeys` is the implementation. */
export const SIGNING_DATA_KEYS = Symbol('SIGNING_DATA_KEYS');

const ENCRYPTION_CONTEXT = { purpose: 'signing-material-at-rest' } as const;

@Injectable()
export class AwsKmsSigningDataKeys implements SigningDataKeys {
  private client: KMSClient | null = null;

  constructor(private readonly config: ConfigService) {}

  async generate(keyArn: string): Promise<{ plaintext: Buffer; wrapped: Buffer }> {
    const answer = await this.kms().send(
      new GenerateDataKeyCommand({ KeyId: keyArn, KeySpec: 'AES_256', EncryptionContext: { ...ENCRYPTION_CONTEXT } }),
    );
    if (!answer.Plaintext || !answer.CiphertextBlob) {
      throw new Error(`KMS returned no data key for ${keyArn}.`);
    }
    return { plaintext: Buffer.from(answer.Plaintext), wrapped: Buffer.from(answer.CiphertextBlob) };
  }

  async unwrap(keyArn: string, wrapped: Buffer): Promise<Buffer> {
    const answer = await this.kms().send(
      new DecryptCommand({ KeyId: keyArn, CiphertextBlob: wrapped, EncryptionContext: { ...ENCRYPTION_CONTEXT } }),
    );
    if (!answer.Plaintext) throw new Error(`KMS returned no plaintext for a data key of ${keyArn}.`);
    return Buffer.from(answer.Plaintext);
  }

  /**
   * Built on first use: a deployment without a KMS key never opens a client. Credentials come from
   * the standard AWS chain (the task's role, or the access keys the S3 storage also reads).
   */
  private kms(): KMSClient {
    if (!this.client) {
      const region = this.config.get<string>('SIGNING_CERT_KMS_REGION') ?? this.config.get<string>('AWS_REGION');
      this.client = new KMSClient(region ? { region } : {});
    }
    return this.client;
  }
}
