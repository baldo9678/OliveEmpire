/** I 26 componenti canonici di UX_Registry.json `shared_contract.components`: un solo export per ciascuno. */
export { AppShell, Header, Sidebar, ContextTabs, Breadcrumb, ScopeSelector, MobileDrawer } from './layout';
export { KPI, DataTable, FilterBar, AssetCard, LotDetail, CapacityMeter, ProgressTimer, StatusLabel, AlertList, Money, Quantity, QuoteSummary, AuditTimeline } from './data';
export { ConfirmDialog, FormField, EmptyState, LoadingState, ErrorState, LockedAction } from './feedback';
export type { Maybe } from './layout';
export type { UiState } from './data';

export const CANONICAL_COMPONENTS = [
  'AppShell', 'Header', 'Sidebar', 'ContextTabs', 'Breadcrumb', 'ScopeSelector', 'KPI', 'DataTable', 'FilterBar', 'AssetCard', 'LotDetail',
  'CapacityMeter', 'ProgressTimer', 'StatusLabel', 'AlertList', 'Money', 'Quantity', 'QuoteSummary', 'ConfirmDialog', 'FormField',
  'EmptyState', 'LoadingState', 'ErrorState', 'LockedAction', 'AuditTimeline', 'MobileDrawer',
] as const;
export type { ContextTab, Crumb, SidebarItem } from './layout';
