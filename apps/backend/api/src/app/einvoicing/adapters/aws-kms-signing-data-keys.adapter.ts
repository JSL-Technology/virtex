import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { SigningDataKeys } from '../services/signing-data-keys';

/** Binds every data key to its purpose: a blob wrapped for a signing certificate unwraps as nothing else. */
const ENCRYPTION_CONTEXT = { purpose: 'signing-material-at-rest' } as const;

/**
 * `SigningDataKeys` over AWS KMS (audit 2026-12-13, A-06): the only file that knows the vendor's SDK
 * (`verify:boundaries`, vendor-sdk-outside-adapter). The vault and everything else see the port.
 */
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
