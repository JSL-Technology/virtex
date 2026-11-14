/**
 * A registered passkey as the account-security screen lists it. Mirrors the server's
 * `PasskeySummary` — no key material, only what the owner reads to decide which to keep or revoke.
 */
export interface Passkey {
  id: string;
  /** Owner-editable label, defaulted from the browser/OS that created it. */
  name: string | null;
  /** `singleDevice` | `multiDevice`. */
  deviceType: string | null;
  /** True when the credential syncs across the owner's devices (iCloud/Google) rather than device-bound. */
  synced: boolean;
  /** Authenticator model GUID (for attributing to a provider), or null if undisclosed. */
  aaguid: string | null;
  transports: string[] | null;
  /** ISO timestamp of the last sign-in with this credential, or null if never used. */
  lastUsedAt: string | null;
  /** ISO timestamp of when the credential was registered. */
  createdAt: string;
}
