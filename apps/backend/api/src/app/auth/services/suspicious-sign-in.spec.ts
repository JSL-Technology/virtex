import { EventEmitter2 } from '@nestjs/event-emitter';
import type { User } from '../../users/entities/user.entity/user.entity';
import { SUSPICIOUS_SIGN_IN, type SuspiciousSignInEvent } from '../events/auth.events';
import { KeyManagementService } from './key-management.service';
import { SecurityAnalysisService } from './security-analysis.service';
import { TokenService } from './token.service';
import { environmentWith } from '../../config/testing/environment';
import { SealedValues } from '../../common/security/sealed-values';

const SANTO_DOMINGO = { city: 'Santo Domingo', country: 'DO', ll: [18.47, -69.89] };
const MADRID = { city: 'Madrid', country: 'ES', ll: [40.42, -3.7] };
const PLACES: Record<string, object> = { '186.6.0.1': SANTO_DOMINGO, '80.58.0.1': MADRID, '10.0.0.1': { city: '', country: '', ll: null } };

const person = { id: 'user-1', email: 'qa@example.test', firstName: 'QA', preferredLanguage: 'es', organizationId: 'org-1', roles: [] } as unknown as User;

/**
 * A sign-in from a place the previous one makes impossible (FU-05).
 *
 * It was noticed only by password without a second factor, compared the sign-in with itself after one,
 * and was announced under a name nobody listened to: whoever owned the account never found out. Here the
 * real token service and the real analysis, over sessions kept in memory.
 */
describe('a sign-in from a place nobody can have travelled to', () => {
  const keys = new KeyManagementService(environmentWith());
  beforeAll(() => keys.onModuleInit());

  function build() {
    const sessions: Array<Record<string, unknown> & { createdAt: Date }> = [];
    const repository = {
      create: (row: object) => ({ ...row }),
      save: async (row: object) => {
        const kept = { id: `rt-${sessions.length}`, ...row, createdAt: new Date() };
        sessions.push(kept);
        return kept;
      },
      findOne: async () => sessions.at(-1) ?? null,
      query: async () => [],
    };
    const geo = {
      getLocation: (ip: string) => PLACES[ip] ?? null,
      calculateDistance: (a: number, b: number, c: number, d: number) => Math.hypot(a - c, b - d) * 111,
    };
    const events = new EventEmitter2();
    const warnings: SuspiciousSignInEvent[] = [];
    events.on(SUSPICIOUS_SIGN_IN.name, (event) => warnings.push(event));

    const analysis = new SecurityAnalysisService(geo as never, {} as never, { query: async () => [] } as never, repository as never, events, {} as never);
    const tokens = new TokenService(
      { sign: () => 'jwt' } as never,
      environmentWith(),
      repository as never,
      geo as never,
      keys,
      {} as never,
      new SealedValues(environmentWith()),
      analysis,
    );
    return { tokens, warnings, sessions };
  }

  it('is told, with both places, whatever way the person signed in', async () => {
    const { tokens, warnings } = build();
    await tokens.generateAuthResponse(person, {}, '186.6.0.1');
    expect(warnings).toEqual([]);

    await tokens.generateAuthResponse(person, {}, '80.58.0.1');
    expect(warnings).toEqual([
      expect.objectContaining({
        userId: 'user-1',
        person: { email: 'qa@example.test', firstName: 'QA', preferredLanguage: 'es' },
        place: { city: 'Madrid', country: 'ES' },
        previousPlace: { city: 'Santo Domingo', country: 'DO' },
      }),
    ]);
  });

  it('is compared with the previous session, not with the one it opens', async () => {
    const { tokens, warnings, sessions } = build();
    await tokens.generateAuthResponse(person, {}, '186.6.0.1');
    await tokens.generateAuthResponse(person, {}, '80.58.0.1');
    expect(sessions).toHaveLength(2);
    expect(warnings).toHaveLength(1);
  });

  it('changing company is not signing in', async () => {
    const { tokens, warnings } = build();
    await tokens.generateAuthResponse(person, {}, '186.6.0.1');
    await tokens.generateAuthResponse(person, { organizationId: 'org-2' }, '80.58.0.1', undefined, false, { replaces: 'session-1' });
    expect(warnings).toEqual([]);
  });

  it('an operator who impersonates the person is not the person travelling', async () => {
    const { tokens, warnings } = build();
    await tokens.generateAuthResponse(person, {}, '186.6.0.1');
    await tokens.generateAuthResponse(person, { isImpersonating: true, originalUserId: 'operator' }, '80.58.0.1');
    expect(warnings).toEqual([]);
  });

  it('an address that resolves to no country says nothing, and never keeps anybody out', async () => {
    const { tokens, warnings } = build();
    await tokens.generateAuthResponse(person, {}, '186.6.0.1');
    await expect(tokens.generateAuthResponse(person, {}, '10.0.0.1')).resolves.toBeDefined();
    expect(warnings).toEqual([]);
  });
});
