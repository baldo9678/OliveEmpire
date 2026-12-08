/**
 * M10-S01 — Consorzi (Master §12, Balance 3.5.22.11 `consortium`). Funzioni pure: livello, lega, limiti dei membri,
 * passo d'asta, garanzia, anti-snipe, riparto del ricavo e gate della generazione delle commesse.
 * Nessun parametro nuovo: tutti i numeri vengono dal registro; i parametri pending bloccano l'azione dipendente.
 */
import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, type Decimal, type DecimalLike } from '../money';

const P = (reg: BalanceRegistry) => ({
  minMembers: reg.param<number>('consortium.min_members'),
  creationEur: reg.param<number>('consortium.creation_eur'),
  entryFeeMax: reg.param<number>('consortium.entry_fee_max'),
  annualFeeMax: reg.param<number>('consortium.annual_fee_max'),
  boardSize: reg.param<number>('consortium.board_size'),
  maxMembers: reg.param<number[]>('consortium.max_members'),
  xpThreshold: reg.param<number[]>('consortium.xp_threshold'),
  leagueMinLevel: reg.param<number[]>('consortium.league_min_level'),
  leagueNames: reg.param<string[]>('consortium.league_names'),
  step: reg.param<number>('consortium.discount_min_step'),
  discountMax: reg.param<number>('consortium.discount_max'),
  penalty: reg.param<number>('consortium.failure_extra_penalty'),
  treasuryShare: reg.param<number>('consortium.treasury_share'),
  xpPerFulfilled: reg.param<number>('consortium.xp_per_fulfilled_eur'),
  cooldownH: reg.param<number>('consortium.change_cooldown_h'),
  orderAuctionH: reg.param<number>('consortium.order_auction_h'),
  snipeMin: reg.param<number>('consortium.anti_snipe_min'),
  snipeMaxMin: reg.param<number>('consortium.anti_snipe_max_min'),
});
export const consortiumParams = P;

/** Livello da XP cumulativi (soglie `xp_threshold`), mai in discesa (il chiamante conserva il massimo). */
export function consortiumLevel(reg: BalanceRegistry, xp: number): number {
  const th = P(reg).xpThreshold; let L = 1;
  while (L < th.length && xp >= th[L]!) L++;
  return L;
}
/** Lega (1 = prima) dal livello: massimo indice con `league_min_level ≤ livello`. */
export function consortiumLeague(reg: BalanceRegistry, level: number): { league: number; name: string } {
  const p = P(reg); let k = 0;
  for (let i = 0; i < p.leagueMinLevel.length; i++) if (level >= p.leagueMinLevel[i]!) k = i;
  return { league: k + 1, name: p.leagueNames[k]! };
}
export function consortiumMaxMembers(reg: BalanceRegistry, level: number): number {
  const m = P(reg).maxMembers; return m[Math.min(level, m.length) - 1]!;
}
/** Quote scelte dal fondatore entro i massimi del registro (centesimi interi, non negative). */
export function validateFees(reg: BalanceRegistry, entryFeeEur: DecimalLike, annualFeeEur: DecimalLike): string[] {
  const p = P(reg); const out: string[] = []; const e = D(entryFeeEur); const a = D(annualFeeEur);
  if (e.lt(0) || e.gt(p.entryFeeMax) || e.decimalPlaces() > 2) out.push(`Quota d'ingresso fra 0 e ${p.entryFeeMax} €`);
  if (a.lt(0) || a.gt(p.annualFeeMax) || a.decimalPlaces() > 2) out.push(`Quota annuale fra 0 e ${p.annualFeeMax} €`);
  return out;
}

/** Garanzia di un'offerta: `Vbase × (sconto + failure_extra_penalty)`, arrotondata al centesimo per eccesso. */
export function bidGuarantee(reg: BalanceRegistry, vbaseEur: DecimalLike, discount: number): Decimal {
  return D(vbaseEur).times(D(discount).plus(P(reg).penalty)).toDecimalPlaces(2, 0);
}
/** Sconto minimo ammesso per la prossima offerta: passo minimo sopra la migliore (o il passo minimo se nessuna). */
export function minNextDiscount(reg: BalanceRegistry, best: number | null): number {
  const p = P(reg); return Number(D(best ?? 0).plus(p.step).toFixed(6));
}
export function validateDiscount(reg: BalanceRegistry, discount: number, best: number | null): string | null {
  const p = P(reg);
  if (!Number.isFinite(discount) || D(discount).decimalPlaces() > 4) return 'Sconto non valido (al massimo quattro decimali, es. 0,1050)';
  if (discount > p.discountMax + 1e-12) return `Sconto oltre il massimo del registro (${(p.discountMax * 100).toLocaleString('it-IT')}%)`;
  const min = minNextDiscount(reg, best);
  if (discount < min - 1e-12) return `Sconto minimo ${(min * 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })}% (passo ${(p.step * 100).toLocaleString('it-IT')}% sulla migliore offerta)`;
  return null;
}
/**
 * Anti-snipe (DEC-188 proposta): un'offerta valida negli ultimi `anti_snipe_min` minuti sposta la chiusura di
 * `anti_snipe_min` minuti dal momento dell'offerta, finché la proroga cumulata non supera `anti_snipe_max_min`.
 */
export function antiSnipe(reg: BalanceRegistry, i: { endsAt: Date; now: Date; extendedMin: number }): { endsAt: Date; extendedMin: number } {
  const p = P(reg); const left = (i.endsAt.getTime() - i.now.getTime()) / 60_000;
  if (left > p.snipeMin) return { endsAt: i.endsAt, extendedMin: i.extendedMin };
  const target = new Date(i.now.getTime() + p.snipeMin * 60_000);
  const add = Math.min((target.getTime() - i.endsAt.getTime()) / 60_000, p.snipeMaxMin - i.extendedMin);
  if (add <= 0) return { endsAt: i.endsAt, extendedMin: i.extendedMin };
  return { endsAt: new Date(i.endsAt.getTime() + add * 60_000), extendedMin: i.extendedMin + add };
}

/**
 * Riparto del ricavo di una commessa eseguita (Master §12): ricavo netto `Vbase × (1 − sconto)`, quota fondo
 * `treasury_share` (centesimo per difetto), resto pro rata ai soci per valore conferito. Tutte le unità hanno lo stesso
 * valore contrattuale, quindi il valore conferito è proporzionale alle unità (DEC-191 proposta); centesimi residui per
 * resto più grande, a parità per ordine di conferimento.
 */
export function revenueSplit(reg: BalanceRegistry, i: { vbaseEur: DecimalLike; discount: number; parts: Array<{ id: string; units: number }> }) {
  const p = P(reg);
  const revenue = D(i.vbaseEur).times(D(1).minus(i.discount)).toDecimalPlaces(2, 1);
  const treasury = revenue.times(p.treasuryShare).toDecimalPlaces(2, 1);
  const pool = revenue.minus(treasury);
  const totalUnits = i.parts.reduce((s, x) => s + x.units, 0);
  if (totalUnits <= 0) throw new Error('Nessun conferimento da ripartire');
  const cents = pool.times(100).toNumber();
  const raw = i.parts.map((x, k) => { const exact = (cents * x.units) / totalUnits; return { id: x.id, k, floor: Math.floor(exact + 1e-9), rem: exact - Math.floor(exact + 1e-9) }; });
  let left = Math.round(cents - raw.reduce((s, x) => s + x.floor, 0));
  for (const x of [...raw].sort((a, b) => b.rem - a.rem || a.k - b.k)) { if (left <= 0) break; x.floor += 1; left -= 1; }
  return { revenueEur: revenue, treasuryEur: treasury, shares: raw.map((x) => ({ id: x.id, eur: D(x.floor).div(100) })) };
}
/** XP consortili di una commessa realizzata: ricavo netto effettivo × `xp_per_fulfilled_eur`. */
export function fulfilledXp(reg: BalanceRegistry, revenueEur: DecimalLike): number {
  return D(revenueEur).times(P(reg).xpPerFulfilled).toNumber();
}

/**
 * Gate della generazione delle commesse: valore base al prezzo corrente NPC (P0-12), scadenze per prodotto/stagione
 * (P0-24), consegna integrale con trasporto interdistrettuale (P0-09). Ogni chiave pending blocca la generazione.
 */
export function contractGenerationBlocks(reg: BalanceRegistry): Array<{ code: string; reason: string }> {
  const out: Array<{ code: string; reason: string }> = [];
  if (reg.isPending('market.npc_offer_seed_required')) out.push({ code: 'P0-12', reason: 'Valore base al prezzo corrente NPC non determinabile: offerte NPC non calibrate (P0-12)' });
  if (reg.isPending('consortium.contract_deadline_rules')) out.push({ code: 'P0-24', reason: 'Scadenze delle commesse per prodotto e stagione non approvate (P0-24)' });
  if (reg.isPending('logistics.distance_matrix_km')) out.push({ code: 'P0-09', reason: 'Consegna integrale: matrice delle distanze e tempi di trasporto non approvati (P0-09)' });
  return out;
}

// ------------------------------------------------------------------------------------------------ P0-24 (3.5.22.12)
export type ContractKind = 'fresh' | 'bulk' | 'pack';
/** Ore reali dall'aggiudicazione alla scadenza di consegna (fresco 12, sfuso 48, confezionato 72): nessuna compressione. */
export function contractDeadlineHours(reg: BalanceRegistry, kind: ContractKind): number {
  return reg.param<number>(`consortium.contract_deadline_rules.${kind}_h`);
}
export function contractDeadlineAt(reg: BalanceRegistry, kind: ContractKind, awardAt: Date): Date {
  return new Date(awardAt.getTime() + contractDeadlineHours(reg, kind) * 3_600_000);
}
/** Decadenza del consigliere: inattivo se l'ultima attività autenticata risale ad almeno `board_inactivity_h` ore reali. */
export function councillorInactive(reg: BalanceRegistry, lastActivity: Date, now: Date): boolean {
  return now.getTime() - lastActivity.getTime() >= reg.param<number>('consortium.board_inactivity_h') * 3_600_000;
}

/** Regole della votazione straordinaria (DEC-203 approvata, `consortium.succession_vote_rules` 3.5.22.13). */
export interface SuccessionRules {
  candidacy_h: number;            // candidature nelle prime ore dall'apertura
  voting_h: number;               // voto nelle ore successive (candidacy_h + voting_h = succession_vote_h)
  electorate: string;             // membri attivi all'apertura ancora attivi al voto
  votes_per_company: number;      // 1
  secret: boolean;
  immutable: boolean;
  candidates: string;             // membri attivi non consiglieri dell'elettorato
  quorum_fraction: number;        // votanti / elettorato all'apertura, per eccesso
  majority: 'relative' | 'absolute';
  tie_break: string[];            // ['longest_membership', 'earliest_candidacy']
  no_candidates_or_no_quorum: string;
  simultaneous_vacancies: string;
  mandate_from: string;
}
/** Regole in vigore, oppure null se ancora pending (votazione non attivabile). */
export function successionRules(reg: BalanceRegistry): SuccessionRules | null {
  return reg.isPending('consortium.succession_vote_rules') ? null : reg.param<SuccessionRules>('consortium.succession_vote_rules');
}
/**
 * Spoglio deterministico: nessun candidato → `no_candidates`; votanti sotto il quorum → `no_quorum`; maggioranza
 * relativa (o assoluta dei votanti) → eletto. Parità secondo `tie_break`: maggiore anzianità di adesione al consorzio
 * (istante di ammissione più antico), poi ordine di candidatura; ultimo criterio tecnico l'id, solo per stabilità.
 * Riceve i voti già aggregati per candidato (il voto è segreto: nessun legame elettore → candidato).
 */
export function tallySuccession(rules: SuccessionRules, i: { electorate: number; voters: number; candidates: Array<{ companyId: string; at: Date; admittedAt: Date }>; votes: Map<string, number> | Record<string, number> }) {
  const get = (id: string) => (i.votes instanceof Map ? i.votes.get(id) : i.votes[id]) ?? 0;
  const crit: Record<string, (a: { at: Date; admittedAt: Date }, b: { at: Date; admittedAt: Date }) => number> = {
    longest_membership: (a, b) => a.admittedAt.getTime() - b.admittedAt.getTime(),
    earliest_candidacy: (a, b) => a.at.getTime() - b.at.getTime(),
  };
  for (const k of rules.tie_break) if (!crit[k]) throw new Error(`Criterio di parità sconosciuto: ${k}`);
  const table = i.candidates.map((c) => ({ companyId: c.companyId, at: c.at, admittedAt: c.admittedAt, votes: get(c.companyId) }))
    .sort((a, b) => b.votes - a.votes || rules.tie_break.reduce((r, k) => r || crit[k]!(a, b), 0) || a.companyId.localeCompare(b.companyId));
  const voters = i.voters;
  const quorum = Math.ceil(rules.quorum_fraction * i.electorate - 1e-9);
  if (!i.candidates.length) return { outcome: 'no_candidates' as const, winner: null, voters, quorum, table };
  if (voters < quorum || voters === 0) return { outcome: 'no_quorum' as const, winner: null, voters, quorum, table };
  const top = table[0]!;
  if (top.votes === 0) return { outcome: 'no_quorum' as const, winner: null, voters, quorum, table };
  if (rules.majority === 'absolute' && top.votes * 2 <= voters) return { outcome: 'no_majority' as const, winner: null, voters, quorum, table };
  const tie = table.length > 1 && table[1]!.votes === top.votes;
  return { outcome: 'elected' as const, winner: top.companyId, voters, quorum, table, tie,
    tieBreak: tie ? (top.admittedAt.getTime() !== table[1]!.admittedAt.getTime() ? 'longest_membership' : top.at.getTime() !== table[1]!.at.getTime() ? 'earliest_candidacy' : 'id') : null };
}

// ------------------------------------------------------------------------------------------------ fattibilità (3.5.22.13)
/** Lotto candidato per una commessa: quantità libera attuale (non riservata), unità richiesta, contenitore intero (sfuso). */
export interface FeasibilityLot { lotId: string; freeQty: string; wholeContainer: boolean }
export interface FeasibilitySpec {
  key: string;
  units: number;
  unitSize: string;
  /** 'first': genera solo se un consorzio idoneo copre tutte le unità e consuma da quello; 'all': commessa già aperta in asta,
   * consuma prudenzialmente da ogni consorzio idoneo (l'aggiudicatario non è ancora noto); 'winner': aggiudicata, consuma le unità mancanti. */
  mode: 'first' | 'all' | 'winner';
  candidates: Array<{ consortiumId: string; lots: FeasibilityLot[] }>;
}
/**
 * Allocazione deterministica della fattibilità (`consortium.contract_feasibility_rule`): ogni unità di scorta è assegnata
 * al più a una commessa (aperte prima, poi le nuove nell'ordine dato). Solo scorte esistenti e libere: nessuna capacità
 * futura, raccolto atteso o merce ipotetica entra nei lotti candidati (responsabilità del chiamante, verificata dai test).
 */
export function allocateFeasibility(specs: FeasibilitySpec[]) {
  const used = new Map<string, Decimal>();
  const rem = (l: FeasibilityLot) => D(l.freeQty).minus(used.get(l.lotId) ?? 0);
  const unitsOf = (l: FeasibilityLot, size: Decimal) => {
    const r = rem(l); if (r.lte(0)) return 0;
    if (l.wholeContainer) return used.has(l.lotId) || !D(l.freeQty).eq(size) ? 0 : 1;
    return r.div(size).floor().toNumber();
  };
  const take = (lots: FeasibilityLot[], size: Decimal, want: number) => {
    let left = want;
    for (const l of lots) { if (left <= 0) break; const u = Math.min(left, unitsOf(l, size)); if (u > 0) { used.set(l.lotId, (used.get(l.lotId) ?? D(0)).plus(size.times(u))); left -= u; } }
    return want - left;
  };
  const out: Array<{ key: string; feasible: boolean; consortiumId: string | null; availableUnits: number }> = [];
  for (const s of specs) {
    const size = D(s.unitSize);
    if (!size.gt(0) || !Number.isInteger(s.units) || s.units <= 0) throw new Error(`Commessa ${s.key}: unità non valide`);
    const cands = [...s.candidates].sort((a, b) => a.consortiumId.localeCompare(b.consortiumId));
    if (s.mode === 'first') {
      let hit: { consortiumId: string; lots: FeasibilityLot[] } | null = null; let best = 0;
      for (const c of cands) { const n = c.lots.reduce((t, l) => t + unitsOf(l, size), 0); best = Math.max(best, n); if (n >= s.units) { hit = c; break; } }
      if (hit) take(hit.lots, size, s.units);
      out.push({ key: s.key, feasible: !!hit, consortiumId: hit?.consortiumId ?? null, availableUnits: best });
    } else {
      for (const c of cands) take(c.lots, size, s.units);
      out.push({ key: s.key, feasible: true, consortiumId: null, availableUnits: s.units });
    }
  }
  return out;
}

/** Gate della partenza di una commessa coperta: trasporto verso l'acquirente (P0-09). */
export function contractDispatchBlock(reg: BalanceRegistry): string | null {
  return reg.isPending('logistics.distance_matrix_km') ? 'Partenza bloccata: tratta e tempi di trasporto verso l’acquirente non definiti (P0-09)' : null;
}
