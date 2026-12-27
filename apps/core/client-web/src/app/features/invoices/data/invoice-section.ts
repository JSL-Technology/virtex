/** The parts an invoice is read and written in, each a tab: what is sold, how it is delivered, and how it is paid. */
export type InvoiceSection = 'content' | 'logistics' | 'finance';
