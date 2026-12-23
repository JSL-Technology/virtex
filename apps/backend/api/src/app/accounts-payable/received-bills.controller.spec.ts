import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ReceivedDocumentAnswerRegistry, type ReceivedDocumentAnswers } from '../contracts/fiscal-records/received-document-answer.contract';
import { ReceivedAnswerDto } from './dto/received-answer.dto';
import { ReceivedBillsController } from './received-bills.controller';

/**
 * Answering a received document is Purchasing's act and electronic invoicing's transmission (QA-16):
 * the route asks through the contract, and says so where nobody can sign.
 */
describe('answering a received document from Purchasing', () => {
  const user = { id: 'user-1', organizationId: 'org-1' } as never;

  it('gives the answer in the name of whoever asked for it', async () => {
    const registry = new ReceivedDocumentAnswerRegistry();
    const answer = jest.fn().mockResolvedValue({ receivedId: 'r1' });
    const resend = jest.fn().mockResolvedValue({ receivedId: 'r1' });
    registry.registerAnswers({ answer, resend } as unknown as ReceivedDocumentAnswers);
    const controller = new ReceivedBillsController({} as never, registry);

    await controller.answer(user, 'r1', { verdict: 'REJECTED', reason: 'Precio distinto' });
    await controller.resendAnswer(user, 'r1');

    expect(answer).toHaveBeenCalledWith('org-1', 'r1', { verdict: 'REJECTED', reason: 'Precio distinto', declaredBy: 'user-1' });
    expect(resend).toHaveBeenCalledWith('org-1', 'r1');
  });

  it('says why where no electronic invoicing is there to sign it; reading answers «none»', async () => {
    const registry = new ReceivedDocumentAnswerRegistry();
    const controller = new ReceivedBillsController({} as never, registry);
    expect(() => controller.answer(user, 'r1', { verdict: 'ACCEPTED' })).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.received.no_answering_service' }),
    );
    await expect(registry.answersOf('org-1', ['r1'])).resolves.toEqual(new Map());
    expect(registry.takesAnswer('DO', '31')).toBe(false);
  });

  it.each([
    [{ verdict: 'ACCEPTED' }, []],
    [{ verdict: 'REJECTED', reason: 'x'.repeat(250) }, []],
    [{ verdict: 'REJECTED', reason: 'x'.repeat(251) }, ['reason']],
    [{ verdict: 'MAYBE' }, ['verdict']],
    [{}, ['verdict']],
  ])('validates %j', (body, invalid) => {
    expect(validateSync(plainToInstance(ReceivedAnswerDto, body)).map((error) => error.property)).toEqual(invalid);
  });
});
