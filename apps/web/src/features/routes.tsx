import { useEffect } from 'react';
import { resolveGuard, type SessionFacts } from '../routes/guards';
import { screenForPath } from '../routes/navigation';
import { useRouter } from '../routes/router';
import { ErrorState, LoadingState } from '../ui/components';
import { AuthPage } from './pages/AuthPage';
import { CompanyPage } from './pages/CompanyPage';
import { DashboardPage } from './pages/DashboardPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { ShellLayout } from './pages/ShellLayout';
import { StarterPage } from './pages/StarterPage';
import { TutorialPage } from './pages/TutorialPage';
import { DistrictMapPage } from './pages/land/DistrictMapPage';
import { LandPurchasePage } from './pages/land/LandPurchasePage';
import { MachinesPage } from './pages/land/MachinesPage';
import { ClimatePage, PhytoPage } from './pages/land/AgriOps';
import { AgendaPage, HistoryPage, PremiumCalendarPage } from './pages/land/AgriPlanning';
import { LayoutPage, PropertyPage, SilosPage, SitesPage, TanksPage } from './pages/industry/IndustryPages';
import { AnalysisPage, ReceptionPage, SortingResultPage } from './pages/industry/IndustryPipeline';
import { AssetConditionPage } from './pages/industry/IndustryLifecycle';
import { ContainersPage, LotExpiryPage, TransitPage, WarehousePage } from './pages/warehouse/WarehousePages';
import { PlotFolderPage } from './pages/land/PlotFolderPage';
import { AuctionsPage, MarketPage, P2PMarketPage } from './pages/market/MarketPages';
import { UlivetiPage } from './pages/land/UlivetiPage';
import { useSession } from './session';
import { SupplierCreditPage } from './pages/finance/SupplierCredit';
import { BalancePage, FinancePage, ForecastPage, LoanPage } from './pages/finance/FinancePages';
import { CampaignsPage, CatalogPage, CommercialPage } from './pages/commercial/CommercialPages';
import { B2BPage, CrmPage, RetailPage } from './pages/commercial/CommercialS02Pages';
import { AbstractCertsPage, BioDopPage } from './pages/commercial/CommercialS03Pages';
import { ManagementPage, ResearchPage, TechTreePage } from './pages/research/ResearchPages';
import { ProgressionPage } from './pages/research/ResearchS02';
import { ConsortiumAuctionsPage, ConsortiumContractPage, ConsortiumLicensesPage, ConsortiumPage } from './pages/consortium/ConsortiumPages';
import { AccountPage } from './pages/account/AccountPage';
import { post } from './api';

/** Presenza esplicita (M11-S01): solo all'apertura e alla navigazione dell'utente, al più ogni 5 minuti; mai da timer o polling. */
let lastPresence = 0;
function sendPresence() { const t = Date.now(); if (t - lastPresence < 5 * 60_000) return; lastPresence = t; void post('/presence', {}).catch(() => { lastPresence = 0; }); }

/** Risolve il percorso in schermata applicando le guardie di accesso; i dati restano sempre quelli del server. */
export function Routes() {
  const { path, search, navigate } = useRouter();
  const { status, me, error, refresh } = useSession();
  const facts: SessionFacts = { authenticated: status === 'authenticated', hasCompany: !!me?.company, nextStep: me?.onboarding?.nextStep ?? null };
  const guard = status === 'loading' || status === 'error' ? null : resolveGuard(facts, path, search);
  const redirect = guard && 'redirect' in guard ? guard.redirect : null;
  useEffect(() => { if (status === 'authenticated') sendPresence(); }, [status, path]);
  useEffect(() => { if (redirect && redirect !== path + search) navigate(redirect, { replace: true }); }, [redirect, path, search, navigate]);

  if (status === 'loading') return <div style={{ padding: 24 }}><LoadingState label="Verifico la sessione" /></div>;
  if (status === 'error') return <div style={{ padding: 24 }}><ErrorState message={error ?? 'Server non raggiungibile'} onRetry={() => void refresh()} /></div>;
  if (redirect) return <div style={{ padding: 24 }}><LoadingState label="Reindirizzamento" /></div>;

  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/login') return <AuthPage />;
  if (p === '/onboarding/azienda') return <CompanyPage />;
  if (p === '/onboarding/distretto') return <StarterPage />;
  if (p === '/onboarding/tutorial') return <TutorialPage />;
  const screen = screenForPath(p);
  return (
    <ShellLayout>
      {() => {
        switch (screen?.id) {
          case 'OE-001': return <DashboardPage />;
          case 'OE-002': return <UlivetiPage />;
          case 'OE-010': return <DistrictMapPage />;
          case 'OE-011': return <LandPurchasePage />;
          case 'OE-012': return <PlotFolderPage />;
          case 'OE-014': return <MachinesPage />;
          case 'OE-048': return <ClimatePage />;
          case 'OE-051': return <PhytoPage />;
          case 'OE-054': return <AgendaPage />;
          case 'OE-003': return <SitesPage />;
          case 'OE-016': return <PropertyPage />;
          case 'OE-017': return <LayoutPage />;
          case 'OE-019': return <SilosPage />;
          case 'OE-020': return <TanksPage />;
          case 'OE-061': return <ReceptionPage />;
          case 'OE-062': return <SortingResultPage />;
          case 'OE-066': return <AnalysisPage />;
          case 'OE-072': return <AssetConditionPage />;
          case 'OE-004': return <WarehousePage />;
          case 'OE-071': return <LotExpiryPage />;
          case 'OE-079': return <TransitPage />;
          case 'OE-081': return <SupplierCreditPage />;
          case 'OE-007': return <FinancePage />;
          case 'OE-031': return <BalancePage />;
          case 'OE-088': return <LoanPage />;
          case 'OE-089': return <ForecastPage />;
          case 'OE-080': return <ContainersPage />;
          case 'OE-005': return <MarketPage />;
          case 'OE-006': return <CommercialPage />;
          case 'OE-025': return <CatalogPage />;
          case 'OE-026': return <CampaignsPage />;
          case 'OE-027': return <CrmPage />;
          case 'OE-028': return <B2BPage />;
          case 'OE-029': return <RetailPage />;
          case 'OE-083': return <BioDopPage />;
          case 'OE-084': return <AbstractCertsPage />;
          case 'OE-023': return <P2PMarketPage />;
          case 'OE-024': return <AuctionsPage />;
          case 'OE-055': return <HistoryPage />;
          case 'OE-095': return <PremiumCalendarPage />;
          case 'OE-008': return <ResearchPage />;
          case 'OE-033': return <TechTreePage />;
          case 'OE-032': return <ManagementPage />;
          case 'OE-037': return <ProgressionPage />;
          case 'OE-009': return <ConsortiumPage />;
          case 'OE-038': return <AccountPage />;
          case 'OE-034': return <ConsortiumAuctionsPage />;
          case 'OE-035': return <ConsortiumContractPage />;
          case 'OE-036': return <ConsortiumLicensesPage />;
          default: return screen ? <PlaceholderPage screen={screen} /> : <NotFoundPage />;
        }
      }}
    </ShellLayout>
  );
}
