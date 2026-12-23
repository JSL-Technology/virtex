import {
  ArrowLeftRight,
  BookOpen,
  Building2,
  ClipboardList,
  FileCheck,
  FileMinus,
  FileText,
  HandCoins,
  Landmark,
  PackageCheck,
  Receipt,
  ScrollText,
  ShoppingBag,
  ShoppingCart,
  Sliders,
  Target,
  Users,
  Wallet,
  type LucideIconData,
} from 'lucide-angular';
import type { Destination, RecordDestinationType } from '@virtex/shared/types';
import { FlowDocumentType } from './relationship-map.models';

/**
 * How the client presents each document type: its icon and what it is in the catalogue of
 * destinations, which knows the screen that opens it.
 *
 * `null` means the product has no screen for that document on its own (a customer receipt is read from
 * its customer's statement), and the node is not a link.
 */
export interface FlowTypePresentation {
  icon: LucideIconData;
  opens: RecordDestinationType | null;
}

export const FLOW_TYPE_REGISTRY: Record<FlowDocumentType, FlowTypePresentation> = {
  SALES_OPPORTUNITY: { icon: Target, opens: null },
  SALES_QUOTE: { icon: FileText, opens: 'quote' },
  SALES_INVOICE: { icon: Receipt, opens: 'invoice' },
  CUSTOMER_PAYMENT: { icon: HandCoins, opens: null },
  POS_SALE: { icon: ShoppingCart, opens: null },
  FISCAL_SUBMISSION: { icon: FileCheck, opens: null },
  PURCHASE_REQUISITION: { icon: ClipboardList, opens: 'purchase_requisition' },
  PURCHASE_ORDER: { icon: ShoppingBag, opens: 'purchase_order' },
  GOODS_RECEIPT: { icon: PackageCheck, opens: 'goods_receipt' },
  VENDOR_BILL: { icon: ScrollText, opens: 'vendor_bill' },
  VENDOR_DEBIT_NOTE: { icon: FileMinus, opens: 'vendor_debit_note' },
  VENDOR_PAYMENT: { icon: Wallet, opens: 'payment_batch' },
  JOURNAL_ENTRY: { icon: BookOpen, opens: 'journal_entry' },
  BANK_TRANSFER: { icon: ArrowLeftRight, opens: null },
  INTERCOMPANY_TRANSACTION: { icon: Building2, opens: null },
  INVENTORY_ADJUSTMENT: { icon: Sliders, opens: 'inventory_adjustment' },
  PAYROLL_RUN: { icon: Users, opens: 'payroll_run' },
  FIXED_ASSET: { icon: Landmark, opens: 'fixed_asset' },
};

export function presentationOf(type: string): FlowTypePresentation {
  return FLOW_TYPE_REGISTRY[type as FlowDocumentType] ?? { icon: FileText, opens: null };
}

/** A document of the map, as what `Destinations` opens. */
export function flowDestination(node: { type: string; id: string; restricted?: boolean }): Destination | null {
  const type = presentationOf(node.type).opens;
  return type && !node.restricted ? { type, id: node.id } : null;
}
