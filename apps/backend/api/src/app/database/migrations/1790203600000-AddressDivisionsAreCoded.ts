import { MigrationInterface, QueryRunner } from 'typeorm';
import { DGII_TERRITORIAL_CODES } from '@virtex/shared/ecf';
import { fiscalFieldOptionsFor, fiscalFieldsFor, knownMarket, storedDivision } from '../../markets';

/**
 * A company's division is stored in one form, and a Dominican company's municipality is a code it
 * chose, not a guess from its city (L-7).
 *
 * ## What was wrong
 *
 * The e-CF read the issuer's province and municipality with a translator for every shape a row
 * might hold (`dgii-catalogues.ts` at b9739aa2, lines 45-104):
 *   - the province as the two-digit division, the schema's six-digit `PP0000`, or a name, compared
 *     without accents;
 *   - the municipality from `organizations.city`, free text: a six-, four- or two-digit code typed
 *     there, or a name compared the same way.
 * A city the catalogue spells otherwise was left out of the comprobante, and nothing said so. The
 * shapes existed because the company's profile edit wrote `state` unchecked (`MaxLength(120)`), while
 * signup accepted only a division code.
 *
 * ## What changes
 *
 *   - Every door that writes the division accepts the market's codes and nothing else
 *     (`storedDivision`). The e-CF reads that one form.
 *   - The Dominican municipality is a fiscal field (`fiscal_profile.municipio`), chosen from the
 *     DGII's catalogue within the company's province, checked where it is answered and again when
 *     the province moves.
 *
 * This migration brings the stored rows to that form:
 *   - each division in a market that codes them becomes the code; a Dominican one held as a name or
 *     as `PP0000` becomes its two digits, as the old reader understood it;
 *   - each Dominican company with a province and a city gets the municipality the old reader derived
 *     from them, where it derived one and the company has not answered. Nothing a comprobante
 *     declared changes.
 *
 * ## Deploy and recovery
 *
 *   - Before writing, up counts the divisions it cannot read as a code of their market, and stops
 *     naming them by country and value. The remedy is to correct each to one of its market's
 *     divisions, as the company would on its profile, and run the migration again.
 *   - Rows are read and written one company at a time, in this migration's transaction.
 *   - Down removes `municipio` from the Dominican profiles: the previous version does not ask it,
 *     and derived it from the city again. The divisions stay in their code form, which the previous
 *     reader also understood.
 */
export class AddressDivisionsAreCoded1790203600000 implements MigrationInterface {
  name = 'AddressDivisionsAreCoded1790203600000';

  public async up(q: QueryRunner): Promise<void> {
    const rows: Array<{ id: string; country: string; state: string | null; city: string | null; profile: Record<string, string> | null }> =
      await q.query(`
        SELECT id, upper(btrim(country)) AS country, state, city, fiscal_profile AS profile
          FROM organizations
         WHERE country IS NOT NULL AND btrim(country) <> ''
         ORDER BY id
      `);

    const unreadable = new Map<string, number>();
    const planned: Array<{ id: string; state: string | null; municipio: string | null }> = [];
    for (const row of rows) {
      if (!knownMarket(row.country)?.profile.address.divisions) continue;
      const raw = (row.state ?? '').trim();
      const state = raw ? (row.country === 'DO' ? dominicanProvince(raw) : storedDivision(row.country, raw)) : null;
      if (raw && state === null) {
        const key = `${row.country} «${raw}»`;
        unreadable.set(key, (unreadable.get(key) ?? 0) + 1);
        continue;
      }
      const municipio =
        row.country === 'DO' && state && !row.profile?.['municipio'] ? declarableMunicipality(state, row.city ?? '') : null;
      if (state !== (row.state ?? null) || municipio) planned.push({ id: row.id, state, municipio });
    }

    if (unreadable.size > 0) {
      const listed = [...unreadable].map(([key, count]) => `${key} × ${count}`).join(', ');
      throw new Error(
        `AddressDivisionsAreCoded: ${[...unreadable.values()].reduce((a, b) => a + b, 0)} company division(s) are no division of their market: ${listed}. ` +
          'Correct each to one of its market\'s divisions, then run the migration again.',
      );
    }

    for (const change of planned) {
      await q.query(
        `UPDATE organizations
            SET state = $2,
                fiscal_profile = CASE WHEN $3::text IS NULL THEN fiscal_profile
                                      ELSE coalesce(fiscal_profile, '{}'::jsonb) || jsonb_build_object('municipio', $3::text) END
          WHERE id = $1`,
        [change.id, change.state, change.municipio],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE organizations SET fiscal_profile = fiscal_profile - 'municipio'
       WHERE upper(btrim(country)) = 'DO' AND fiscal_profile ? 'municipio'
    `);
  }
}

// ── The old reader, frozen here: what each stored shape meant ───────────────────────────────────

const PLACES = DGII_TERRITORIAL_CODES.filter(([code]) => !code.endsWith('0000'));
const PLACE_CODES = new Set(PLACES.map(([code]) => code));

function plain(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .trim();
}

/** The two-digit province a stored Dominican value named: the code, `PP0000`, or the name. */
function dominicanProvince(raw: string): string | null {
  if (/^\d{2}$/.test(raw)) return storedDivision('DO', raw);
  if (/^\d{6}$/.test(raw)) return raw.endsWith('0000') ? storedDivision('DO', raw.slice(0, 2)) : null;
  const wanted = plain(raw).replace(/^provincia /, '');
  const match = DGII_TERRITORIAL_CODES.find(([code, name]) => code.endsWith('0000') && plain(name) === wanted);
  return match ? storedDivision('DO', match[0].slice(0, 2)) : null;
}

/**
 * The municipality the old reader derived from a province and a city, as one of the places the
 * market now offers within that province, or null where it derived none.
 */
function declarableMunicipality(province: string, city: string): string | null {
  const raw = city.trim();
  let derived: string | null = null;
  if (/^\d{6}$/.test(raw)) derived = raw.startsWith(province) && PLACE_CODES.has(raw) ? raw : null;
  else if (/^\d{4}$/.test(raw)) derived = raw.startsWith(province) && PLACE_CODES.has(`${raw}00`) ? `${raw}00` : null;
  else if (/^\d{2}$/.test(raw)) derived = PLACE_CODES.has(`${province}${raw}00`) ? `${province}${raw}00` : null;
  else if (raw) {
    const candidates = PLACES.filter(([code, name]) => code.startsWith(province) && plain(name) === plain(raw));
    derived = (candidates.find(([code]) => code.endsWith('00')) ?? candidates[0])?.[0] ?? null;
  }
  if (!derived) return null;

  // The market offers each place once; a seat it leaves out is declared as the place it repeats.
  const field = fiscalFieldsFor('DO').find((candidate) => candidate.key === 'municipio');
  const offered = field ? fiscalFieldOptionsFor(field, undefined, { division: province }) : [];
  const isOffered = (code: string) => offered.some((option) => option.code === code);
  if (isOffered(derived)) return derived;
  if (derived.endsWith('01') && isOffered(`${derived.slice(0, 4)}00`)) return `${derived.slice(0, 4)}00`;
  const name = PLACES.find(([code]) => code === derived)?.[1];
  const repeated = PLACES.find(
    ([code, other]) => code.startsWith(province) && other === name && isOffered(code),
  );
  return repeated?.[0] ?? null;
}
