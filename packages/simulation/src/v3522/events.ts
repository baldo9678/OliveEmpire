/**
 * M01-c — Tipi di evento dello scheduler v3.5.22 (Master §2) e loro ordine a parità di istante.
 * I ranghi sono un ordinamento strutturale, non parametri di gioco: a stessa data si completano output,
 * spedizioni e pagamenti già dovuti; poi si chiude l'annata; si apre la nuova; infine le nuove partenze.
 * Ordinamento stabile (execute_at, priority, id), garantito dallo scheduler condiviso.
 */
export const EVENT_ORDER_V3522 = {
  // 1. Completamenti e output già maturati
  OPERATION_OUTPUT_TICK: 100,
  AGRI_HARVEST_TICK: 101,
  AGRI_PASS_START: 105,
  OPERATION_COMPLETE: 110,
  AGRI_PASS_COMPLETE: 111,
  AGRI_RENEWAL_COMPLETE: 112,
  IRRIGATION_INSTALL_COMPLETE: 115,
  IND_EXPANSION_COMPLETE: 116,
  IND_ASSET_READY: 117,
  IND_UPGRADE_COMPLETE: 118,
  IND_BLEND_COMPLETE: 119,
  IND_CONSTRUCTION_STEP: 120,
  IND_JOB_COMPLETE: 121,
  IND_CAMPAIGN_COMPLETE: 122,
  RETAIL_BUILD_COMPLETE: 123,
  FERMENTATION_COMPLETE: 120,
  CONTAINER_RETURN: 130,
  CONTAINER_RETURN_ARRIVAL: 131, // M12-B06 (N12): arrivo del contenitore reso (diagonale P0-09), nessun teletrasporto
  SITE_TRANSFER_ARRIVAL: 139, // M12-B06 (N12): arrivo del trasferimento fra sedi dello stesso distretto
  MKT_CONTRACT_DEPART: 138,
  CONTRACT_DELIVERY: 140,
  CONS_CONTRACT_DEADLINE: 144,
  CONS_BOARD_INACTIVITY: 145,
  CONS_ELECTION_CLOSE: 146,
  AGRI_MATERIAL_DELIVERY: 141,
  PKG_ORDER_DELIVERY: 142,
  PKG_CONTAINER_CLEAN: 143,
  // 2. Pagamenti dovuti
  INVOICE_DUE: 150,
  RECEIVABLE_DUE: 151,
  LOAN_PAYMENT: 160,
  TAX_PAYMENT: 161,
  CREDIT_STATUS_CHECK: 162,
  FIN_SATURATION_PLAN_DEADLINE: 163,
  RD_STEP: 170,
  RD_COMPLETE: 171,
  RD_CENTER_COMPLETE: 172,
  IND_RETROFIT_COMPLETE: 173,
  CONS_AUCTION_CLOSE: 174,
  AUCTION_CLOSE: 170,
  // 3. Aggiornamenti di stato del mondo
  WEATHER_UPDATE: 175,
  AGRICULTURE_UPDATE: 180,
  AGRI_SLOT_UPDATE: 181,
  MARKET_PRICE_UPDATE: 185,
  B2B_ARRIVAL: 184,
  B2B_OFFER_EXPIRE: 183, // Alpha 11D: expire unanswered offers before new draws
  B2B_SHIP_CHECK: 185, // M12-B07-B (N10): verifica del fallimento 48 h dopo la scadenza di spedizione
  GDO_DELIVERY_DUE: 186, // M12-B07-B (N9): apertura del periodo di consegna contrattuale
  GDO_DELIVERY_CHECK: 187, // M12-B07-B (N9): verifica della consegna contrattuale
  ECOM_ARRIVAL: 188,
  GDO_TENDER_CLOSE: 189, // M12-B07-B (N9): chiusura della gara e aggiudicazione // M12-B07-B (N8): consegna dell'ordine e-commerce // M12-B05-B: arrivo della consegna B2B nel distretto (diagonale P0-09), evento di terzi
  AGENT_PROSPECT: 190, // M12-B09 (N11-A): prospect dell'agente distribuito nel periodo
  AGENT_PERIOD_END: 191, // M12-B09 (N11-A): fine del periodo di servizio, rinnovo o cessazione
  FAIR_OPEN: 192, // M12-B09 (N11-F): apertura dell'edizione e assegnazione dei prospect dal bacino unico
  CONTAINER_TRANSFER_ARRIVAL: 193, // M12-B09 (T1): arrivo dei contenitori pieni e travaso a destinazione
  CONTAINER_TRANSFER_RETURN: 194, // M12-B09 (T1): rientro dei contenitori vuoti all'origine
  B2B_AGGREGATION_CLOSE: 186,
  RETAIL_TICK: 187,
  B2B_ORDER_WINDOW: 189, // M12-B04: occasioni d'ordine dei clienti acquisiti (DEC-253, sperimentale alpha)
  IND_QUEUE_RECHECK: 188, // M12-B03: verifica periodica dei lavori fermi per liquidità (solo notifica, nessun riavvio automatico)
  NPC_DEMAND_UPDATE: 190,
  NPC_DECISION: 195,
  // 4. Confine d'annata (barriere)
  SEASON_CLOSE: 200,
  SEASON_OPEN: 300,
  // 5. Nuove partenze
  VACATION_START: 350,
  VACATION_END: 360,
  ACCOUNT_INACTIVITY_CHECK: 365,
  SCHEDULED_START: 400,
} as const;

export type EventTypeV3522 = keyof typeof EVENT_ORDER_V3522;

/** Barriere: nessun evento successivo parte prima che chiusura/apertura dell'annata siano concluse. */
export const BARRIER_EVENTS_V3522: readonly EventTypeV3522[] = ['SEASON_CLOSE', 'SEASON_OPEN'];

export function eventSpec(type: EventTypeV3522): { priority: number; isBarrier: boolean; suspendable: boolean } {
  const priority = EVENT_ORDER_V3522[type];
  if (priority === undefined) throw new Error(`Tipo evento v3.5.22 sconosciuto: ${type}`);
  return { priority, isBarrier: BARRIER_EVENTS_V3522.includes(type), suspendable: VACATION_SUSPENDED_EVENTS.includes(type) };
}

/**
 * M11-S02 (3.5.22.14, `account.vacation_rules`): eventi interni dell'azienda sospesi durante la vacanza e riprogrammati al
 * rientro della durata effettiva. Tutti gli altri (pagamenti, incassi, rate, imposte, eventi consortili, consegne di terzi,
 * controlli di credito, fine vacanza) mantengono le scadenze originali.
 */
export const VACATION_SUSPENDED_EVENTS: readonly EventTypeV3522[] = [
  'OPERATION_OUTPUT_TICK', 'OPERATION_COMPLETE', 'AGRI_HARVEST_TICK', 'AGRI_PASS_START', 'AGRI_PASS_COMPLETE', 'AGRI_RENEWAL_COMPLETE',
  'IRRIGATION_INSTALL_COMPLETE', 'IND_EXPANSION_COMPLETE', 'IND_ASSET_READY', 'IND_UPGRADE_COMPLETE', 'IND_BLEND_COMPLETE', 'IND_CONSTRUCTION_STEP',
  'IND_JOB_COMPLETE', 'IND_CAMPAIGN_COMPLETE', 'RETAIL_BUILD_COMPLETE', 'RETAIL_TICK', 'IND_QUEUE_RECHECK', 'FERMENTATION_COMPLETE', 'PKG_CONTAINER_CLEAN',
  'RD_STEP', 'RD_COMPLETE', 'RD_CENTER_COMPLETE', 'IND_RETROFIT_COMPLETE', 'B2B_AGGREGATION_CLOSE', 'B2B_ORDER_WINDOW', 'SCHEDULED_START',
];
