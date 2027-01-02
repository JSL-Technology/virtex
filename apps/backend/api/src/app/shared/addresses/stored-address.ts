import { BadRequestError } from '../../i18n/localized.exception';
import {
  addressLineLabelKey,
  storedAddress,
  type AddressHolder,
  type AddressInput,
  type StoredAddress,
} from '../../markets';

/**
 * The address in its stored form (`storedAddress`), or the refusal every door gives: one error that
 * names each line the country's documents would not accept, by the market's word for it in the
 * reader's language, with each problem for a client that marks the fields.
 */
export function assertStoredAddress(
  countryCode: string | null | undefined,
  input: AddressInput,
  holder: AddressHolder,
): StoredAddress {
  const result = storedAddress(countryCode, input, holder);
  if (result.ok) return result.address;
  // Each line once, in the reader's language: a cited message per line, which the server and the
  // clients word alike and join into one phrase.
  const lines = [
    ...new Set(
      result.problems.map((problem) =>
        addressLineLabelKey(countryCode, problem.line),
      ),
    ),
  ].map((messageKey) => ({ messageKey }));
  throw new BadRequestError('addresses.refused', {
    lines,
    problems: result.problems.map(({ line, reason }) => ({ line, reason })),
  });
}
