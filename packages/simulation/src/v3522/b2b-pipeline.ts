import type { BalanceRegistry } from '@olive/balance/v3522';
import { uniform } from '../rng';

/**
 * M12-B04 — Acquisizione B2B e generazione degli ordini (Master §10). Funzioni pure.
 *
 * Normato (Master §10 + Balance `commercial`):
 * - campagna «lead_b2b»: budget minimo `campaign_types.lead_b2b.min_budget`; lead = budget / CPL (`lead_horeca_eur`),
 *   consumo reale (si paga solo il lead effettivamente generato), limitati dal pubblico disponibile e dalla capienza
 *   prospect del CRM; i lead persistono `lead_duration_annate` annate; conversione = base del canale
 *   (`lead_horeca_conversion`) × (`conversion_rep_floor` + rep/100), probabilità limitata a [0,1];
 * - nessun ordine garantito: un cliente acquisito ha un fabbisogno annuo finito e condiviso (P0-15).
 *
 * Sperimentale, DEC-253 (non approvato, attivo solo nei mondi alpha che lo abilitano):
 * - un'occasione d'ordine per cliente e finestra di `b2b_aggregation_min_window_h` ore reali;
 * - quantità = residuo annuo del cliente / finestre residue dell'annata, in confezioni intere (per difetto);
 * - accettazione del prezzo di catalogo con la curva `Pr(WTP ≥ p) = 1/(1 + (p/WTPmedian)^exponent)`
 *   (`oil.blend.wtp_probability_exponent`), WTPmedian = prezzo al consumo di riferimento × `commercial.channel_WTP`
 *   del tipo di cliente; estrazione unica per (azienda, cliente, finestra), non ripetibile;
 * - scadenza di consegna = offerta + 2 finestre.
 */
export const HORECA_LEAD_TYPES = ['Ristorante', 'Bar', 'Hotel'] as const;
export const DEC253 = { dueWindows: 2 } as const;

export interface LeadPlan { budgetEur: number; cplEur: number; leads: number; spendEur: number; conversion: number; expectedClients: number; limitedBy: 'budget' | 'audience' | 'crm' | null; blocked: string[] }
export function leadCampaignPlan(reg: BalanceRegistry, i: { budgetEur: number; audience: number; crmFree: number; rep: number }): LeadPlan {
  const c = (k: string) => reg.param<number>(`commercial.${k}`);
  const min = reg.param<Record<string, { min_budget: number }>>('commercial.campaign_types').lead_b2b!.min_budget;
  const cpl = c('lead_horeca_eur');
  const byBudget = Math.floor(i.budgetEur / cpl + 1e-9);
  const leads = Math.max(0, Math.min(byBudget, i.audience, i.crmFree));
  const limitedBy = leads === byBudget ? (byBudget > 0 ? 'budget' : null) : leads === i.audience ? 'audience' : 'crm';
  const conversion = Math.min(1, Math.max(0, c('lead_horeca_conversion') * (c('conversion_rep_floor') + i.rep / 100)));
  const blocked: string[] = [];
  if (i.budgetEur < min) blocked.push(`Budget minimo ${min} €`);
  if (leads === 0) blocked.push(i.audience === 0 ? 'Nessun cliente HoReCa del distretto disponibile come prospect' : i.crmFree === 0 ? 'Capienza prospect del CRM esaurita' : 'Budget insufficiente per un lead');
  return { budgetEur: i.budgetEur, cplEur: cpl, leads, spendEur: Math.round(leads * cpl * 100) / 100, conversion, expectedClients: leads * conversion, limitedBy, blocked };
}

/** Ordine deterministico dei prospect candidati: permutazione stabile dal seed del mondo (nessuna scelta del giocatore). */
export function leadOrder(seed: string, companyId: string, campaignKey: string, customerIds: string[]): string[] {
  return [...customerIds].sort((a, b) => uniform(`${seed}:lead:${companyId}:${campaignKey}:${a}`) - uniform(`${seed}:lead:${companyId}:${campaignKey}:${b}`) || (a < b ? -1 : 1));
}
/** Estrazione unica della conversione del lead (mai ripetuta). */
export function leadDraw(seed: string, companyId: string, customerId: string): number { return uniform(`${seed}:lead-conv:${companyId}:${customerId}`); }

// ------------------------------------------------------------------------------------------------ DEC-253 (sperimentale)
export function windowsLeft(seasonEndsAt: number, at: number, windowH: number): number { return Math.max(1, Math.ceil((seasonEndsAt - at) / (windowH * 3_600_000) - 1e-9)); }
/** Confezioni ordinate nella finestra: residuo / finestre residue, per difetto; 0 → nessun ordine. */
export function orderUnits(remaining: number, windows: number, netPerUnit: number): number {
  if (!(remaining > 0) || !(netPerUnit > 0)) return 0;
  return Math.floor(remaining / windows / netPerUnit + 1e-9);
}
export function channelWtpFactor(reg: BalanceRegistry, customerType: string): number | null {
  const m = reg.param<Record<string, number>>('commercial.channel_WTP');
  const key: Record<string, string> = { Ristorante: 'ristorante', Hotel: 'hotel', Gastronomia: 'gastronomia', Bar: 'ristorante' };
  const k = key[customerType]; return k !== undefined && m[k] !== undefined ? m[k]! : null;
}
export function acceptanceProbability(reg: BalanceRegistry, unitPrice: number, wtpMedianUnit: number): number {
  if (!(unitPrice > 0) || !(wtpMedianUnit > 0)) return 0;
  return 1 / (1 + Math.pow(unitPrice / wtpMedianUnit, reg.param<number>('oil.blend.wtp_probability_exponent')));
}
export function orderDraw(seed: string, companyId: string, customerId: string, windowAtIso: string): number { return uniform(`${seed}:b2b-order:${companyId}:${customerId}:${windowAtIso}`); }
