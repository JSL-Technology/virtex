import type { OfflineTaxpayers } from '@virtex/shared/types';

/** What the server hands a till of its registry, with these numbers in it. */
export async function offlineTaxpayers(active: string[], despiteCheckDigit: string[] = [], versionId = 7): Promise<OfflineTaxpayers> {
  const { buildMembershipFilter } = await import('@virtex/shared/membership-filter');
  const encoded = async (numbers: string[]) => Buffer.from(await buildMembershipFilter(numbers, 16)).toString('base64');
  return { versionId, authority: 'DGII', publishedOn: '2026-12-22', active: await encoded(active), despiteCheckDigit: await encoded(despiteCheckDigit) };
}
