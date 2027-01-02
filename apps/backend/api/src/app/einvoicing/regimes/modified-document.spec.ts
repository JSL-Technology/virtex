import {
  ModifiedDocumentReference,
  requiredSequence,
} from './modified-document';

describe('requiredSequence', () => {
  const reference = (sequence: number | null): ModifiedDocumentReference =>
    ({
      fiscalNumber: 'F-0077',
      documentType: '33',
      issueDate: '2026-06-10',
      documentKey: null,
      authorityHandle: null,
      sequence,
      series: '',
      reasonCode: '3',
      reasonText: null,
    }) as ModifiedDocumentReference;

  it('is the consecutive the referenced document recorded when it was issued', () => {
    expect(requiredSequence(reference(77))).toBe(77);
  });

  // The SII's FolioRef was read out of the number's digits in its place, and AFIP's Nro written as 0.
  it.each([
    ['none', null],
    ['zero, which names no document', 0],
    ['a negative', -3],
    ['a fraction', 7.5],
  ])(
    'refuses %s rather than reading one out of the formatted number',
    (_case, sequence) => {
      expect(() => requiredSequence(reference(sequence))).toThrow(
        expect.objectContaining({
          messageKey: 'einvoicing.modified_document_has_no_authority_sequence',
        }),
      );
    },
  );
});
