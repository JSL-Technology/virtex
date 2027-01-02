import { AuthorityTransportError } from '../authority-delivery';

/**
 * A failed exchange with the DGII (`AuthorityTransportError`): whether it may have reached the DGII
 * is `deliveryOf`'s reading, the same for every authority.
 */
export class DgiiTransportError extends AuthorityTransportError {}
