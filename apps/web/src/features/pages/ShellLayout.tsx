import {QuickAccess} from './QuickAccess';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ROOTS, PROFILE, menuPresentation, QUICK_ROOT_IDS, ancestry, menuRootFor, pathOf, screenById, screenForPath, isScreenId, type NavScreen } from '../../routes/navigation';
import { useRouter } from '../../routes/router';
import { offsetFrom, ServerClockContext } from '../../ui/clock';
import { AlertList, AppShell, Breadcrumb, ContextTabs, ErrorState, Header, LoadingState, MobileDrawer, Sidebar, type ContextTab, type Crumb, type SidebarItem } from '../../ui/components';
import { Banner, Icon } from '../../ui/primitives';
import { Link } from '../../routes/router';
import { post, type NotificationRow, type ShellSummary } from '../api';
import { useApi, useSession } from '../session';
import { SandboxBar } from './SandboxBar';
import { OperationalFlow } from './OperationalFlow';

/** Voci della sidebar da Navigation.json: nove root + profilo, identiche su desktop e mobile (`drawer_uses_sidebar`). */
export function sidebarItems(): { primary: SidebarItem[]; profile: SidebarItem } {
  return {
    primary: ROOTS.map((r) => ({ id: r.target, label: menuPresentation(r.target, r.label).label, group: menuPresentation(r.target, r.label).group, icon: r.icon, href: pathOf(r.target) ?? '/dashboard' })),
    profile: { id: PROFILE.target, label: 'Profilo aziendale', icon: 'user', href: pathOf(PROFILE.target) ?? '/profilo' },
  };
}

function tabsFor(screen: NavScreen): { tabs: ContextTab[]; activeId: string | null } | null {
  const root = menuRootFor(screen);
  if (!root) return null;
  const list = root === 'profile' ? PROFILE.tabs : root.tabs;
  const activeId = list.find((t) => t.target === screen.id)?.target ?? ancestry(screen.id).map((a) => a.id).reverse().find((id) => list.some((t) => t.target === id)) ?? null;
  return {
    activeId,
    tabs: list.map((t) => {
      const path = isScreenId(t.target) ? pathOf(t.target) : null;
      return { id: t.target, label: t.label, href: path && !path.includes(':') ? path : null,
        ...(path && !path.includes(':') ? {} : { lockedReason: isScreenId(t.target) ? 'schermata con parametro obbligatorio: si apre da un elenco' : 'destinazione non ancora definita in Navigation.json' }) };
    }),
  };
}

export function breadcrumbFor(screen: NavScreen): Crumb[] {
  return ancestry(screen.id).map((a) => ({ label: menuPresentation(a.id, a.label).label === a.label || ROOTS.some(r => r.target === a.id) ? menuPresentation(a.id, a.label).label : a.label, ...(a.path && !a.path.includes(':') ? { href: a.path } : {}) }));
}

export interface ShellContextValue { summary: ShellSummary | null }

/** Shell autenticata condivisa: header con dati reali del server, sidebar, tab, breadcrumb, notifiche e navigazione mobile. */
export function ShellLayout({ children, overlay }: { children: (s: { summary: ShellSummary; reloadSummary: () => void }) => ReactNode; overlay?: ReactNode }) {
  const { path } = useRouter();
  const { me, logout } = useSession();
  const shell = useApi<ShellSummary>('/shell');
  const notif = useApi<{ notifications: NotificationRow[] }>('/notifications');
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const notifBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const { primary, profile } = useMemo(sidebarItems, []);
  // Il tutorial (OE-042) si svolge sulla dashboard reale: breadcrumb e tab sono quelli della Dashboard, non della sequenza di onboarding.
  const screen = path === '/onboarding/tutorial' ? screenById('OE-001') : screenForPath(path);
  const root = screen ? menuRootFor(screen) : undefined;
  const activeId = root === 'profile' ? profile.id : root ? root.target : null;

  // Aggiornamento periodico dei dati di intestazione (cassa, notifiche): solo letture.
  const reloadShell = shell.reload, reloadNotif = notif.reload;
  useEffect(() => { const t = window.setInterval(() => { reloadShell(); reloadNotif(); }, 30000); return () => window.clearInterval(t); }, [reloadShell, reloadNotif]);
  // Dopo un'azione confermata la sessione viene aggiornata: la cassa in intestazione si rilegge subito.
  const reloadRef = useRef(reloadShell); reloadRef.current = reloadShell;
  const firstMe = useRef(true);
  useEffect(() => { if (firstMe.current) { firstMe.current = false; return; } reloadRef.current(); }, [me]);

  const clock = useMemo(() => ({ offsetMs: shell.data ? offsetFrom(shell.data.serverNow) : 0 }), [shell.data]);
  const markRead = useCallback(async (id: string) => { await post(`/notifications/${id}/read`); reloadNotif(); reloadShell(); }, [reloadNotif, reloadShell]);
  const tabs = screen ? tabsFor(screen) : null;
  const crumbs = screen ? breadcrumbFor(screen) : [{ label: 'Pagina non trovata' }];

  const header = shell.data ? (
    <Header companyName={shell.data.company.name}
      cash={{ status: 'available', value: shell.data.cash.available }}
      credit={{ status: 'unavailable', reason: shell.data.credit.reason }}
      season={{ status: 'available', value: { number: shell.data.season.number, detail: `mese simulato ${shell.data.season.simulatedMonth}/${shell.data.season.monthsPerYear}`, detailShort: `mese ${shell.data.season.simulatedMonth}/${shell.data.season.monthsPerYear}` } }}
      serverNowIso={shell.data.serverNow} alertCount={shell.data.unreadNotifications} onOpenNotifications={() => setNotifOpen(true)}
      profileHref={profile.href} notificationsRef={notifBtn} />
  ) : (
    <><Link to="/dashboard" className="oe-brand"><Icon name="leaf" size={24} />Olive Empire</Link><span style={{ marginLeft: 'auto' }}>{me?.company?.name}</span></>
  );

  const bottomNav = (
    <nav className="oe-bottomnav" aria-label="Navigazione rapida">
      {primary.filter((i) => QUICK_ROOT_IDS.some(id => id === i.id)).map((i) => (
        <Link key={i.id} to={i.href} className="oe-bottomnav__item" aria-current={i.id === activeId ? 'page' : undefined}><Icon name={i.icon} /><span>{menuPresentation(i.id, i.label).short}</span></Link>
      ))}
      <button ref={moreBtn} type="button" className="oe-bottomnav__item" aria-current={activeId && !QUICK_ROOT_IDS.some(id => id === activeId) ? 'page' : undefined} onClick={() => setMoreOpen(true)} aria-haspopup="dialog"><Icon name="ellipsis" /><span>Altro</span></button>
    </nav>
  );

  return (
    <ServerClockContext.Provider value={clock}>
      <AppShell header={<>{header}<QuickAccess/></>} sidebar={<Sidebar items={primary} activeId={activeId} secondary={[profile]} />} bottomNav={bottomNav}
        overlay={<>
          {overlay}
          <MobileDrawer open={moreOpen} onClose={() => setMoreOpen(false)} title="Tutte le sezioni" returnFocusRef={moreBtn}>
            <div onClick={(event) => { if (event.target instanceof Element && event.target.closest('a')) setMoreOpen(false); }}><Sidebar items={primary} activeId={activeId} secondary={[profile]} /></div>
            <div className="oe-nav__sep" />
            <button type="button" className="oe-btn oe-btn--tertiary" onClick={() => void logout()}><Icon name="log-out" size={16} />Esci</button>
          </MobileDrawer>
          <MobileDrawer open={notifOpen} onClose={() => setNotifOpen(false)} title="Notifiche" returnFocusRef={notifBtn}>
            {notif.loading && !notif.data ? <LoadingState label="Carico le notifiche" /> : notif.error ? <ErrorState message={notif.error.message} onRetry={notif.reload} /> : (
              <AlertList emptyMessage="Nessuna notifica" onMarkRead={(id) => void markRead(id)}
                items={(notif.data?.notifications ?? []).map((n) => ({ id: n.id, severity: 'info' as const, message: n.message, at: n.createdAt, read: !!n.readAt, href: null }))} />)}
          </MobileDrawer>
        </>}>
        <div className="oe-stack">
          <SandboxBar />
          <Breadcrumb items={crumbs} />
          {tabs ? <ContextTabs tabs={tabs.tabs} activeId={tabs.activeId} /> : null}
          {path !== '/onboarding/tutorial' ? <OperationalFlow /> : null}
          {shell.error && !shell.data ? <ErrorState message={shell.error.message} onRetry={shell.reload} />
            : !shell.data ? <LoadingState label="Carico i dati dell’azienda" />
            : <>
                {shell.error ? <Banner tone="warning" title="Dati non aggiornati">Ultimo aggiornamento non riuscito: {shell.error.message}</Banner> : null}
                <div key={path} className="oe-page-arrival">{children({ summary: shell.data, reloadSummary: shell.reload })}</div>
              </>}
        </div>
      </AppShell>
    </ServerClockContext.Provider>
  );
}

export { screenById };
