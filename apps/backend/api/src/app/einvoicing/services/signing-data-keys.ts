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

/**
 * The injection token of the port. The implementation is the AWS KMS adapter
 * (`einvoicing/adapters/aws-kms-signing-data-keys.adapter.ts`), the one file that imports the SDK.
 */
export const SIGNING_DATA_KEYS = Symbol('SIGNING_DATA_KEYS');
