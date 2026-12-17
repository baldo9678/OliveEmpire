import { industrialB2bActive } from './industrial-b2b';
import { many, type Queryable } from '../../db';
import { loadWorldV3522 } from './context';

/**
 * M12-B10 — canale distributori e grossisti: sola esposizione delle componenti già normate nel Balance 3.5.22.16
 * (bacino per distretto, taglie, fabbisogni annui, commissione, termini d'incasso, prezzo di riferimento distributore,
 * referenze ammesse, penali B2B generali). Frequenza, quantità minima per ordine, curva di accettazione (WTP) e prezzo di
 * riferimento del grossista non sono normati: nessun ordine viene generato (nessun ordine artificiale).
 */
export async function distributorChannelView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId); const c = (k: string) => w.reg.param<unknown>(k);
  const active=industrialB2bActive(w);
  const needs = (c('commercial.client_needs') as Array<{ type: string; oil_L: number[]; table_kg: number[] }>).filter((x) => x.type === 'Distributore' || x.type === 'Grossista');
  const pools = c('commercial.pool_per_district') as Record<string, number>;
  const sizes = c('commercial.customer_size_distribution') as Record<string, number[]>;
  const terms = c('commercial.payment_terms_sim_days') as Record<string, number>;
  const commission = (c('packaging.commission') as Record<string, number>).distributore;
  const crm = await many<{ type: string; stage: string; n: string }>(q, `SELECT cu.customer_type AS type, e.stage, count(*)::text n FROM com_crm_entries e JOIN com_customers cu ON cu.id = e.customer_id
     WHERE e.company_id = $1 AND cu.customer_type IN ('Distributore','Grossista') GROUP BY 1, 2`, [companyId]);
  return {
    normed: needs.map((x) => ({ type: x.type, poolPerDistrict: pools[x.type] ?? null, sizeShares: sizes[x.type] ?? null, oilLAnnual: x.oil_L, tableKgAnnual: x.table_kg,
      paymentTermsSimDays: terms[x.type.toLowerCase()] ?? null, commission: x.type === 'Distributore' || active ? commission : null })),
    referencePrice: active ? 'Fusti PK04: riferimento semilavorato; confezionati: riferimento distributore del Balance. Prezzo libero.' : 'Distributore: prezzo consigliato C_ref / (1 − commissione − margine obiettivo) con tetto relativo alla GDO (Master §10, `cref.distributore`); grossista: nessun prezzo di riferimento',
    generalRules: ['Penali B2B di ritardo e fallimento (`commercial.b2b_penalty`, `b2b_failure_penalty`)', 'Referenze ammesse al canale `distributore` da `packaging.allowed_channels_by_reference`', active?'Minimo 50 fusti interi o un pallet completo di confezionati; fabbisogno finito condiviso con NPC e altri fornitori.':'Orientamento approvato: ordini periodici in pallet completi, fabbisogno finito e condiviso'],
    missing: active?['IBC e altri semilavorati non ancora abilitati']:['Frequenza degli ordini (finestre per annata)', 'Quantità per ordine e minimo in pallet completi', 'Curva di accettazione / WTP del canale (assente in `commercial.channel_WTP`)', 'Prezzo di riferimento del grossista', 'Conversione d’acquisizione dedicata (oggi solo via agenti)'],
    crm: crm.map((x) => ({ type: x.type, stage: x.stage, n: Number(x.n) })),
    orders: { active, reason: active?'Ordini fusti a rendere e confezionati: minimo 50 fusti oppure un pallet completo; consegna locale.':'Ordini dei distributori non attivabili: frequenza, quantità, WTP e prezzo del grossista non normati (proposta in M12_B10_Report §5). Nessun ordine artificiale.' },
  };
}
