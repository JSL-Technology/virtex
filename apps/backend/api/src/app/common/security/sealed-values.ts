import { Injectable, Logger } from '@nestjs/common';
import { isPlainName } from '@virtex/shared/formats';
import { Environment, processEnvironment } from '../../config/environment';
import { InternalServerError } from '../../i18n/localized.exception';
import { decryptUnauthenticated, decryptWith, encryptWith } from './aead';
import { contentDigest, mac } from './digests';
import { stretchedKey } from './keys';

/**
 * What something is stored encrypted for. Each use has keys of its own, so what is taken from one
 * place opens nothing in another, and a form of writing it down.
 */
export type SealedUse =
  /** What identifies a person or moves their money, and the secrets a company gives us: identity documents, bank accounts. */
  | 'personal-data'
  /** What lets somebody in: second factors, the credentials of an identity provider or of an authority, the address of a session. */
  | 'account-secret';

/** A key of the ring and the name that what it sealed carries. */
interface RingKey {
  readonly name: string;
  readonly key: Buffer;
}

const PERSONAL_DATA_SALT = 'virtex-pii-column-salt';
/** The salt of the first secrets stored, from before there was a variable for it. Only read. */
const FIRST_SALT = 'salt';
const ACCOUNT_SECRET_FORM = 'v2';
/** What personal data was marked with before a key had a name: all of it, whatever the key was. */
const UNNAMED = /^v\d+$/;

/** Deriving a key takes a tenth of a second on purpose: once per secret and salt. */
const derived = new Map<string, RingKey>();

function ringKey(secret: string, salt: string): RingKey {
  const id = `${salt}\u0000${secret}`;
  let known = derived.get(id);
  if (!known) {
    const key = stretchedKey(secret, salt);
    known = { name: contentDigest('virtex:key-name:', key).slice(0, 8), key };
    derived.set(id, known);
  }
  return known;
}

/**
 * What the server stores encrypted: seals it, opens it and says with which key it was sealed.
 *
 * There were two of these over the same secret, each with its own derivation and its own form, and
 * a third façade over one of them (audit of 27-dic-2026, FU-40). The one that sealed identity
 * documents and bank accounts marked everything «v1», whatever key it used: the day the secret was
 * changed following the guide, none of them could have been read again.
 *
 * ## The keys
 *
 * `ENCRYPTION_SECRET` seals and opens. `ENCRYPTION_SECRET_PREVIOUS`, while it is there, only opens.
 * A key names itself —its name is a digest of it—, so changing the secret takes nothing but
 * changing it: `ResealingService` writes again, every night, what the previous one still seals, and
 * says when it can go.
 *
 * ## The forms
 *
 * Both come from the columns that have them, and the version before this one reads both:
 *
 *  - `personal-data`: `name.iv.data.tag`, in base64url. The name is the key's. `v1.…` and the three
 *    parts alone are from before keys had one.
 *  - `account-secret`: `v2:iv:data:tag`, in hexadecimal. It does not say its key, so each one is
 *    tried: GCM authenticates, and the wrong one is refused instead of giving something else. The
 *    three shapes before it —`iv:tag:data`, `iv:data:tag` and `iv:data`— are told apart the same way.
 */
@Injectable()
export class SealedValues {
  private readonly logger = new Logger(SealedValues.name);

  constructor(private readonly environment: Environment) {}

  seal(use: SealedUse, content: string): string {
    const { name, key } = this.keys(use)[0];
    const { iv, data, tag } = encryptWith(key, content);
    return use === 'personal-data'
      ? [name, ...[iv, data, tag].map((part) => part.toString('base64url'))].join('.')
      : [ACCOUNT_SECRET_FORM, ...[iv, data, tag].map((part) => part.toString('hex'))].join(':');
  }

  open(use: SealedUse, sealed: string): string {
    const opened = this.attempt(use, sealed);
    if (opened) return opened.content;
    const mark = use === 'personal-data' && sealed.split('.').length === 4 ? sealed.split('.')[0] : undefined;
    // The person who asked can do nothing about it; whoever runs the server can put the key back.
    this.logger.error(
      { event: 'sealed_value_unreadable', use, sealedWith: mark, ring: this.keys(use).map(({ name }) => name) },
      'A stored value was sealed with a key this server does not have. If ENCRYPTION_SECRET was changed, the one before goes in ENCRYPTION_SECRET_PREVIOUS.',
    );
    throw new InternalServerError('auth.stored_secret_could_not_decrypted');
  }

  /** Whether a stored value has one of the forms of its use. What was stored before being sealed has none. */
  isSealed(use: SealedUse, value: string): boolean {
    const parts = value.split(use === 'personal-data' ? '.' : ':');
    if (use === 'personal-data') return (parts.length === 3 || parts.length === 4) && parts.every((part) => isPlainName(part));
    return parts.length === 4 ? parts[0] === ACCOUNT_SECRET_FORM : parts.length === 3 || parts.length === 2;
  }

  /** Whether it is sealed with the key in force and in the form of today: nothing is left to do with it. */
  isCurrent(use: SealedUse, sealed: string): boolean {
    const [current] = this.keys(use);
    if (use === 'personal-data') return sealed.split('.').length === 4 && sealed.startsWith(`${current.name}.`);
    return sealed.startsWith(`${ACCOUNT_SECRET_FORM}:`) && this.attempt(use, sealed)?.name === current.name;
  }

  /** Whether another key can still open what this one does not: a change of secret is under way. */
  isChangingKey(): boolean {
    return this.keys('personal-data').length > 1;
  }

  /**
   * The same for the same value, always, and nothing without the key: what a unique index or a
   * search compares in the place of what is sealed. Not a plain digest, because the identity
   * documents of a country are few enough to try them all.
   */
  fingerprint(value: string | null | undefined): string | null {
    return this.fingerprints(value)[0] ?? null;
  }

  /** The one of today and, while the key is being changed, the one of before. */
  fingerprints(value: string | null | undefined): string[] {
    if (!value) return [];
    return this.keys('personal-data').map(({ key }) => mac(key, value.trim()).toString('hex'));
  }

  /** The keys of a use, the one that seals first. */
  private keys(use: SealedUse): RingKey[] {
    const salt = use === 'personal-data' ? PERSONAL_DATA_SALT : this.environment.get('AUTH_SALT');
    return this.secrets().map((secret) => ringKey(secret, salt));
  }

  private secrets(): string[] {
    const current = this.environment.get('ENCRYPTION_SECRET');
    const previous = this.environment.get('ENCRYPTION_SECRET_PREVIOUS')?.trim();
    return previous && previous !== current ? [current, previous] : [current];
  }

  private attempt(use: SealedUse, sealed: string): { name: string; content: string } | null {
    const readings = use === 'personal-data' ? this.personalData(sealed) : this.accountSecret(sealed);
    for (const { name, read } of readings) {
      try {
        return { name, content: read().toString('utf8') };
      } catch {
        // Not this key, or not this shape: GCM says no to both without giving anything away.
      }
    }
    return null;
  }

  private personalData(sealed: string): Array<{ name: string; read: () => Buffer }> {
    const parts = sealed.split('.');
    const mark = parts.length === 4 ? parts[0] : null;
    const [iv, data, tag] = parts.slice(-3).map((part) => Buffer.from(part, 'base64url'));
    if (parts.length < 3 || parts.length > 4) return [];
    const ring = this.keys('personal-data');
    const named = ring.filter(({ name }) => name === mark);
    const candidates = named.length ? named : mark === null || UNNAMED.test(mark) ? ring : [];
    return candidates.map(({ name, key }) => ({ name, read: () => decryptWith(key, { iv, data, tag }) }));
  }

  private accountSecret(sealed: string): Array<{ name: string; read: () => Buffer }> {
    const parts = sealed.split(':');
    const versioned = parts.length === 4 && parts[0] === ACCOUNT_SECRET_FORM;
    const [iv, second, third] = (versioned ? parts.slice(1) : parts).map((part) => Buffer.from(part, 'hex'));
    if (!versioned && parts.length !== 3 && parts.length !== 2) return [];
    // The first salt is from before the form had a version: what has one was never sealed under it.
    const first = versioned ? [] : this.secrets().map((secret) => ringKey(secret, FIRST_SALT));
    return [...this.keys('account-secret'), ...first].flatMap(({ name, key }) => {
      if (parts.length === 2) return [{ name, read: () => decryptUnauthenticated(key, iv, second) }];
      const inOrder = { name, read: () => decryptWith(key, { iv, data: second, tag: third }) };
      const tagFirst = { name, read: () => decryptWith(key, { iv, data: third, tag: second }) };
      return versioned ? [inOrder] : [tagFirst, inOrder];
    });
  }
}

/** For what nobody can hand it to: the columns an entity reads and writes, which TypeORM builds. */
export const processSealedValues = (): SealedValues => new SealedValues(processEnvironment());
