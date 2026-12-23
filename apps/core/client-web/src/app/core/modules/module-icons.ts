import {
  type LucideIconData,
  ArrowLeftRight, Banknote, BarChart2, Bell, Blocks, BookOpen, BookText, Boxes, Briefcase,
  CalendarCheck, CalendarClock, CalendarRange, CheckCircle, CheckSquare, ClipboardCheck,
  ClipboardList, ClipboardPlus, Clock, Coins, Construction, CreditCard, DownloadCloud, Factory,
  FileMinus, FilePen, FilePlus, FileText, FolderArchive, FolderTree, Gauge, GitCompareArrows, GitMerge, HandCoins,
  History, Home, Inbox, Landmark, Layers, Layers3, LayoutDashboard, LayoutGrid, Library, ListChecks,
  ListTree, Network, NotebookTabs, Package, PackageCheck, PackagePlus, PackageSearch, Percent, Ship, PhoneCall, Puzzle, Receipt,
  Ruler, Scale, ScrollText, Search, Settings2, Share2, ShieldAlert, ShieldCheck, ShoppingBag, ShoppingCart, Sparkles, Store,
  Table2, Tag, TrendingUp, Truck, Upload, UploadCloud, UserCog, UserPlus, Users, UsersRound,
  Warehouse, Waves, Workflow,
} from 'lucide-angular';

/**
 * Icon names, resolved.
 *
 * A manifest names its icon as a string so the manifest stays data — importable by a test, by the
 * route generator and by the window host without dragging the icon library into any of them. The
 * sidebar is the one place that needs the drawing, so the lookup lives here.
 *
 * `moduleIcon()` falls back rather than throwing: a missing icon is a cosmetic defect and must not
 * be able to take down the navigation. `module-manifest.spec.ts` fails on an unknown name, so the
 * fallback covers the running app while the build covers the mistake.
 */
const ICONS: Record<string, LucideIconData> = {
  ArrowLeftRight, Banknote, BarChart2, Bell, Blocks, BookOpen, BookText, Boxes, Briefcase,
  CalendarCheck, CalendarClock, CalendarRange, CheckCircle, CheckSquare, ClipboardCheck,
  ClipboardList, ClipboardPlus, Clock, Coins, Construction, CreditCard, DownloadCloud, Factory,
  FileMinus, FilePen, FilePlus, FileText, FolderArchive, FolderTree, Gauge, GitCompareArrows, GitMerge, HandCoins,
  History, Home, Inbox, Landmark, Layers, Layers3, LayoutDashboard, LayoutGrid, Library, ListChecks,
  ListTree, Network, NotebookTabs, Package, PackageCheck, PackagePlus, PackageSearch, Percent, Ship, PhoneCall, Puzzle, Receipt,
  Ruler, Scale, ScrollText, Search, Settings2, Share2, ShieldAlert, ShieldCheck, ShoppingBag, ShoppingCart, Sparkles, Store,
  Table2, Tag, TrendingUp, Truck, Upload, UploadCloud, UserCog, UserPlus, Users, UsersRound,
  Warehouse, Waves, Workflow,
};

export function moduleIcon(name: string): LucideIconData {
  return ICONS[name] ?? LayoutGrid;
}

export function isKnownIcon(name: string): boolean {
  return name in ICONS;
}
