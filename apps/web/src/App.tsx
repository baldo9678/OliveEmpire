import type { CompanyDto, OutboxEventDto, UserDto, WorldStateDto } from '@olive/shared';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { DemoBar } from './components/DemoBar';
import { SeasonBand } from './components/SeasonBand';
import { api, ApiError, demoApi, farmApi, type FarmCatalog, type NotificationDto } from './lib/api';
import { useServerNow } from './lib/clock';
import { formatDateTime, formatEuro, formatKg, tzAbbrev } from './lib/format';
import { useLive } from './lib/live';
import { Agriculture } from './screens/Agriculture';
import { Estate } from './screens/Estate';
import { Finance } from './screens/Finance';
import { Certifications } from './screens/Certifications';
import { Gate } from './screens/Gate';
import { Industry } from './screens/Industry';
import { SecondaryMarket } from './screens/SecondaryMarket';
import { Contracts } from './screens/Contracts';
import { Marketing } from './screens/Marketing';
import { Calendar } from './screens/Calendar';
import { LandCatalog } from './screens/LandCatalog';
import { Market } from './screens/Market';
import { Onboarding } from './screens/Onboarding';
import { Operations } from './screens/Operations';
import { Warehouse } from './screens/Warehouse';

type Screen = 'estate' | 'land' | 'agriculture' | 'industry' | 'operations' | 'calendar' | 'warehouse' | 'market' | 'secondary' | 'contracts' | 'marketing' | 'certifications' | 'finance';

const EVENT_LABELS: Record<string, string> = {
  COMPANY_CREATED: 'azienda costituita',
  LAND_PURCHASED: 'terreno acquistato',
  ORCHARD_PURCHASED: 'uliveto acquistato',
  ORCHARD_PLANTED: 'messa a dimora completata',
  IRRIGATION_INSTALLED: 'impianto irriguo installato',
  OPERATION_STARTED: 'lavorazione avviata',
  OPERATION_TICK: 'avanzamento lavorazione',
  OPERATION_STOPPED: 'lavorazione interrotta',
  OFFICIAL_SALE: 'vendita al mercato ufficiale',
  OFFICIAL_PRICES_UPDATED: 'nuove quotazioni ufficiali',
  WEATHER_EVENT: 'evento climatico',
  SEASON_OPENED: 'nuova annata aperta',
  SEASON_CLOSED: 'annata chiusa',
  SCHEDULER_DEAD_LETTER: 'evento di sistema non elaborato',
  FACILITY_BUILD_STARTED: 'cantiere aperto',
  FACILITY_READY: 'stabilimento operativo',
  OPERATION_BLOCKED: 'lavorazione bloccata',
  BATCH_NON_CONFORMING: 'lotto non conforme',
  MARKET_ORDER_PLACED: 'ordine pubblicato',
  MARKET_TRADE: 'scambio eseguito sul secondario',
  MARKET_ORDER_EXPIRED: 'ordine scaduto',
  MARKET_ORDER_CANCELLED: 'ordine annullato',
  NPC_REFERENCE_PRICES: 'nuovi prezzi di riferimento',
  COMMISSIONS_PUBLISHED: 'nuove commesse dai clienti',
  CONTRACT_ACCEPTED: 'commessa accettata',
  CONTRACT_DELIVERED: 'consegna registrata',
  CONTRACT_DEFAULTED: 'commessa scaduta con penale',
  INVOICE_PAID: 'fattura incassata',
  NETWORK_UPGRADE_STARTED: 'sviluppo della rete avviato',
  NETWORK_READY: 'nuovo livello di rete attivo',
  SCHEDULE_STARTED: 'avvio programmato eseguito',
  SCHEDULE_BLOCKED: 'avvio programmato bloccato',
  LOAN_ISSUED: 'finanziamento erogato',
  COMPANY_STATUS: 'cambio di stato dell’azienda',
};

const NAV: Array<{ id: Screen; label: string; icon: ReactElement }> = [
  { id: 'estate', label: 'Azienda', icon: <path d="M3 10.5 12 4l9 6.5V20H3z M9 20v-5h6v5" /> },
  { id: 'land', label: 'Terreni', icon: <path d="M2 18l6-9 4 5 3-3 7 7z M16 7a2 2 0 1 0 0-.1" /> },
  { id: 'agriculture', label: 'Agricoltura', icon: <path d="M12 21V11 M12 11c0-4 3-7 7-7 0 4-3 7-7 7z M12 14c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z" /> },
  { id: 'industry', label: 'Industria', icon: <path d="M3 20V11l5 3V11l5 3V7l4-3v16z M3 20h18 M17 20V9" /> },
  { id: 'operations', label: 'Centro operativo', icon: <path d="M12 3v3 M12 18v3 M3 12h3 M18 12h3 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" /> },
  { id: 'calendar', label: 'Calendario', icon: <path d="M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5" /> },
  { id: 'warehouse', label: 'Magazzino', icon: <path d="M3 9l9-5 9 5v11H3z M7 20v-7h10v7 M7 16h10" /> },
  { id: 'market', label: 'Mercato agricolo', icon: <path d="M4 19l5-6 4 3 7-9 M15 7h5v5" /> },
  { id: 'secondary', label: 'Mercato secondario', icon: <path d="M4 8h13l-3-3 M20 16H7l3 3" /> },
  { id: 'contracts', label: 'Commesse', icon: <path d="M7 3h8l4 4v14H7z M15 3v4h4 M10 12h6 M10 16h6" /> },
  { id: 'marketing', label: 'Marketing e rete', icon: <path d="M4 10v4l12 5V5z M16 9h2a2 2 0 0 1 0 6h-2 M7 15l1 5" /> },
  { id: 'certifications', label: 'Certificazioni', icon: <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z M8.5 12l2.5 2.5 4.5-5" /> },
  { id: 'finance', label: 'Finanza', icon: <path d="M4 20V10 M10 20V4 M16 20v-7 M22 20H2" /> },
];

type Session =
  | { state: 'loading' }
  | { state: 'anonymous' }
  | { state: 'ready'; user: UserDto; company: CompanyDto | null };

export function App() {
  const [session, setSession] = useState<Session>({ state: 'loading' });
  const [world, setWorld] = useState<WorldStateDto | null>(null);
  const [screen, setScreen] = useState<Screen>('estate');
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [revision, setRevision] = useState(0);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<FarmCatalog | null>(null);
  const [opsSummary, setOpsSummary] = useState<{ active: number; blocked: number; bufferKg: number } | null>(null);
  const [demo, setDemo] = useState(false);
  useEffect(() => { void demoApi.state().then((d) => setDemo(!!d)); }, []);

  const loadWorld = useCallback(() => api.worldState().then(setWorld).catch(() => setFatal('Server di gioco non raggiungibile.')), []);
  const loadSession = useCallback(async () => {
    try {
      const me = await api.me();
      setSession({ state: 'ready', user: me.user, company: me.company });
      if (me.company) setNotifications((await api.notifications(me.company.id)).notifications);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setSession({ state: 'anonymous' });
      else setFatal('Server di gioco non raggiungibile.');
    }
  }, []);

  useEffect(() => { void loadWorld(); void loadSession(); }, [loadWorld, loadSession]);
  // Riallinea l'orologio e l'annata al server ogni minuto.
  useEffect(() => { const t = setInterval(loadWorld, 60_000); return () => clearInterval(t); }, [loadWorld]);

  const serverNow = useServerNow(world, 1000, demo);
  // Al cambio d'annata ricarica lo stato del mondo.
  useEffect(() => {
    if (world && serverNow >= new Date(world.clock.seasonEndsAt).getTime() + 2000) void loadWorld();
  }, [serverNow, world, loadWorld]);

  const ready = session.state === 'ready' && session.company !== null;
  const resync = useCallback(() => { void loadSession(); setRevision((r) => r + 1); }, [loadSession]);
  const onEvent = useCallback((e: OutboxEventDto) => {
    setLastEvent(`${EVENT_LABELS[e.type] ?? e.type}, ${new Date(e.createdAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`);
    if (e.type.startsWith('SEASON_')) void loadWorld();
    if (e.companyId) resync();
  }, [loadWorld, resync]);
  const live = useLive(ready, onEvent, resync);

  useEffect(() => { if (ready && !catalog) farmApi.catalog().then(setCatalog).catch(() => undefined); }, [ready, catalog]);
  // Barra operativa: dati reali del server, ricaricati a ogni evento.
  useEffect(() => {
    if (!ready) return;
    Promise.all([farmApi.operations(true), farmApi.inventory()]).then(([o, i]) => setOpsSummary({
      active: o.operations.filter((x) => x.status === 'running').length,
      blocked: o.operations.filter((x) => x.status === 'blocked').length,
      bufferKg: i.lots.filter((l) => l.unit === 'kg').reduce((s, l) => s + Number(l.quantityKg), 0),
    })).catch(() => setOpsSummary(null));
  }, [ready, revision]);
  const changed = useCallback(() => { setRevision((r) => r + 1); void loadSession(); }, [loadSession]);

  if (fatal) return <main className="onboard"><div className="error-box" role="alert">{fatal} Riprova tra poco ricaricando la pagina.</div></main>;
  if (session.state === 'loading' || !world) return <main className="onboard"><p className="muted">Connessione al mondo di gioco…</p></main>;
  if (session.state === 'anonymous') return <Gate world={world} onAuthenticated={loadSession} />;
  if (!session.company) return <Onboarding user={session.user} world={world} onCreated={loadSession} />;

  const { user, company } = session;
  const tz = user.timezone;
  const unread = notifications.some((n) => !n.readAt);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="mark">Olive Empire<small>{world.world.name}</small></div>
        <div className="company">
          <b>{company.name}</b>
          <span>{company.regionName}</span>
        </div>
        <SeasonBand world={world} serverNow={serverNow} />
        <div className="spacer" />
        <div className="cash">
          <b className="num">{formatEuro(company.cash.available)}</b>
          <span>disponibile{company.cash.reserved !== '0.00' ? `, ${formatEuro(company.cash.reserved)} impegnati` : ''}</span>
        </div>
        <span className="plan-badge" title="Piano dell’account">{user.plan === 'premium' ? 'Premium' : 'Base'}</span>
        <button className="icon-btn" aria-label={`Notifiche${unread ? ', non lette presenti' : ''}`} aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0" /></svg>
          {unread && <span className="dot" />}
        </button>
      </header>

      <nav className="nav" aria-label="Sezioni">
        {NAV.map((n) => (
          <button key={n.id} aria-current={screen === n.id ? 'page' : undefined} onClick={() => setScreen(n.id)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">{n.icon}</svg>
            {n.label}
          </button>
        ))}
        <div className="nav-foot">
          <button onClick={async () => { await api.logout(); setSession({ state: 'anonymous' }); }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M15 4h4v16h-4 M10 8l-4 4 4 4 M6 12h10" /></svg>
            Esci
          </button>
        </div>
      </nav>

      <main className="main" id="main">
        {demo && <DemoBar world={world} timezone={tz} premium={user.plan === 'premium'} onAdvanced={() => { void loadWorld(); changed(); }} />}
        {screen === 'estate' && <Estate company={company} world={world} revision={revision} onNavigate={setScreen} />}
        {screen === 'land' && <LandCatalog company={company} world={world} catalog={catalog} onChanged={changed} />}
        {screen === 'agriculture' && <Agriculture catalog={catalog} revision={revision} timezone={tz} onChanged={changed} />}
        {screen === 'industry' && <Industry company={company} world={world} revision={revision} serverNow={serverNow} timezone={tz} onChanged={changed} />}
        {screen === 'operations' && <Operations revision={revision} timezone={tz} serverNow={serverNow} onChanged={changed} />}
        {screen === 'warehouse' && <Warehouse revision={revision} serverNow={serverNow} onChanged={changed} />}
        {screen === 'market' && <Market revision={revision} timezone={tz} serverNow={serverNow} onChanged={changed} />}
        {screen === 'calendar' && <Calendar revision={revision} timezone={tz} serverNow={serverNow} plan={user.plan} catalog={catalog} onChanged={changed} />}
        {screen === 'secondary' && <SecondaryMarket revision={revision} timezone={tz} onChanged={changed} />}
        {screen === 'contracts' && <Contracts revision={revision} timezone={tz} serverNow={serverNow} onChanged={changed} />}
        {screen === 'marketing' && <Marketing revision={revision} timezone={tz} onChanged={changed} />}
        {screen === 'certifications' && <Certifications revision={revision} timezone={tz} seasonNo={world.clock.seasonNo} onChanged={changed} />}
        {screen === 'finance' && <Finance company={company} timezone={tz} revision={revision} onChanged={changed} />}
      </main>

      <footer className="strip" aria-label="Centro operativo">
        <span className="live" data-status={demo ? 'live' : live}><i />{demo ? 'Demo a turni' : live === 'live' ? 'In tempo reale' : live === 'connecting' ? 'Connessione…' : 'Disconnesso, riconnessione in corso'}</span>
        {opsSummary && (
          <>
            <button className="strip-link" onClick={() => setScreen('operations')}>Operazioni in corso: <b>{opsSummary.active}</b>{opsSummary.blocked > 0 && <>, bloccate: <b className="bad">{opsSummary.blocked}</b></>}</button>
            <button className="strip-link" onClick={() => setScreen('warehouse')}>In magazzino: <b>{formatKg(opsSummary.bufferKg)}</b></button>
          </>
        )}
        <span className="num">Ora server {new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' }).format(serverNow)} UTC, tua ora {new Intl.DateTimeFormat('it-IT', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(serverNow)} {tzAbbrev(tz)}</span>
        {lastEvent && <span className="muted">Ultimo evento: {lastEvent}</span>}
      </footer>

      {drawer && (
        <div className="drawer" role="dialog" aria-label="Notifiche">
          <header><b>Notifiche</b><button className="btn btn-quiet" onClick={() => setDrawer(false)}>Chiudi</button></header>
          {notifications.length === 0 ? (
            <p style={{ padding: '1rem' }} className="muted small">Nessuna notifica. Qui arriveranno output pronti, incassi e blocchi delle operazioni.</p>
          ) : (
            <ul>
              {notifications.map((n) => (
                <li key={n.id}><span>{n.message}</span><span className="muted">{formatDateTime(n.createdAt, tz)}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
