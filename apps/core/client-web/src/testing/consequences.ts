import { ConsequenceId } from '@virtex/shared/types';

/**
 * A person who answers every window: yes, with a reason where one is asked, or no to all of them.
 * What was asked is in the calls; which action it was for, in the consent the request received.
 */
export const answering = (yes = true, reason = 'QA-reason') => ({
  confirm: jest.fn().mockResolvedValue(yes),
  prompt: jest.fn().mockResolvedValue(yes ? reason : null),
});

/** The consent a request must have been given: for this action and, where it asks one, this reason. */
export const agreedTo = (action: ConsequenceId, reason?: string) => expect.objectContaining(reason ? { action, reason } : { action });

/** Lets the answers to the windows arrive. */
export const answered = () => new Promise<void>((resolve) => setTimeout(resolve));
