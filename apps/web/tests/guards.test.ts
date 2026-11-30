import { describe, expect, it } from 'vitest';
import { homeFor, isOnboardingPath, ONBOARDING_PATHS, resolveGuard, safeNext, type SessionFacts } from '../src/routes/guards';
import { ONBOARDING_SEQUENCE, pathOf, DEFAULT_AUTHENTICATED, DEFAULT_UNAUTHENTICATED } from '../src/routes/navigation';

const anon: SessionFacts = { authenticated: false, hasCompany: false, nextStep: null };
const noCompany: SessionFacts = { authenticated: true, hasCompany: false, nextStep: null };
const noStarter: SessionFacts = { authenticated: true, hasCompany: true, nextStep: 'OE-041' };
const inTutorial: SessionFacts = { authenticated: true, hasCompany: true, nextStep: 'OE-042' };
const done: SessionFacts = { authenticated: true, hasCompany: true, nextStep: null };

describe('M02 — guardie di accesso', () => {
  it('i percorsi di onboarding coincidono con Navigation.json (sequenza OE-039 → 040 → 041 → 042 → 001)', () => {
    expect(ONBOARDING_SEQUENCE).toEqual(['OE-039', 'OE-040', 'OE-041', 'OE-042', 'OE-001']);
    expect(ONBOARDING_PATHS.company).toBe(pathOf('OE-040'));
    expect(ONBOARDING_PATHS.district).toBe(pathOf('OE-041'));
    expect(ONBOARDING_PATHS.tutorial).toBe(pathOf('OE-042'));
    expect(pathOf(DEFAULT_AUTHENTICATED)).toBe('/dashboard');
    expect(pathOf(DEFAULT_UNAUTHENTICATED)).toBe('/login');
  });

  it('non autenticato: tutto porta al login, con ripristino della route (tranne radice e onboarding)', () => {
    expect(resolveGuard(anon, '/login')).toEqual({ allow: true });
    expect(resolveGuard(anon, '/finanza', '?x=1')).toEqual({ redirect: `/login?next=${encodeURIComponent('/finanza?x=1')}` });
    expect(resolveGuard(anon, '/')).toEqual({ redirect: '/login' });
    expect(resolveGuard(anon, '/onboarding/distretto')).toEqual({ redirect: '/login' });
  });

  it('segue la sequenza di onboarding senza saltare passi', () => {
    expect(homeFor(noCompany)).toBe('/onboarding/azienda');
    expect(homeFor(noStarter)).toBe('/onboarding/distretto');
    expect(homeFor(inTutorial)).toBe('/onboarding/tutorial');
    expect(homeFor(done)).toBe('/dashboard');
    for (const f of [noCompany, noStarter, inTutorial]) {
      for (const p of ['/dashboard', '/uliveti', '/finanza/bilancio']) expect(resolveGuard(f, p)).toEqual({ redirect: homeFor(f) });
    }
    expect(resolveGuard(noCompany, '/onboarding/distretto')).toEqual({ redirect: '/onboarding/azienda' });
    expect(resolveGuard(noStarter, '/onboarding/tutorial')).toEqual({ redirect: '/onboarding/distretto' });
    expect(resolveGuard(noStarter, '/onboarding/azienda')).toEqual({ allow: true }); // pagina «azienda già creata»
    expect(resolveGuard(inTutorial, '/onboarding/tutorial')).toEqual({ allow: true });
  });

  it('onboarding concluso: area autenticata accessibile, onboarding e login rimandano alla dashboard', () => {
    expect(resolveGuard(done, '/uliveti')).toEqual({ allow: true });
    expect(resolveGuard(done, '/')).toEqual({ redirect: '/dashboard' });
    for (const p of Object.values(ONBOARDING_PATHS)) expect(resolveGuard(done, p)).toEqual({ redirect: '/dashboard' });
    expect(resolveGuard(done, '/login', '?next=%2Ffinanza')).toEqual({ redirect: '/finanza' });
    expect(resolveGuard(done, '/login')).toEqual({ redirect: '/dashboard' });
    expect(resolveGuard(noStarter, '/login', '?next=%2Ffinanza')).toEqual({ redirect: '/onboarding/distretto' });
  });

  it('next accetta solo percorsi interni (nessun open redirect)', () => {
    expect(safeNext('/finanza')).toBe('/finanza');
    for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/login', '', null, undefined]) expect(safeNext(bad as string | null)).toBeNull();
    expect(isOnboardingPath('/onboarding/tutorial/')).toBe(true);
    expect(isOnboardingPath('/dashboard')).toBe(false);
  });
});
