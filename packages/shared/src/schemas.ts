import { z } from 'zod';

/** Importo monetario come stringa decimale (mai float). Max 2 decimali. */
export const MoneyString = z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'importo non valido');

export const RegisterRequest = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10, 'minimo 10 caratteri').max(200),
  displayName: z.string().trim().min(2).max(60),
  timezone: z.string().trim().min(1).max(64).default('Europe/Rome'),
});
export type RegisterRequest = z.infer<typeof RegisterRequest>;

export const LoginRequest = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const CreateCompanyRequest = z.object({
  name: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[\p{L}\p{N} .,'&-]+$/u, 'caratteri non ammessi'),
  /** v3.5.3: cultivar di partenza; la sede va in una regione dove è predominante. */
  cultivarCode: z.string().trim().min(2).max(32).optional(),
  /** Regione: facoltativa con la cultivar (scelta fra le regioni vocate), obbligatoria senza. */
  regionCode: z.string().trim().min(2).max(32).optional(),
}).refine((b) => b.cultivarCode !== undefined || b.regionCode !== undefined, { message: 'Indica la cultivar o la regione' });
export type CreateCompanyRequest = z.infer<typeof CreateCompanyRequest>;

export const LandQuoteQuery = z.object({
  regionCode: z.string().min(2).max(32),
  hectares: z.coerce.number().int().min(1).max(30),
});

// ---- DTO di risposta (condivisi tra API e web) ----

export interface UserDto {
  id: string;
  email: string;
  displayName: string;
  timezone: string;
  plan: 'base' | 'premium';
}

export interface WorldClockDto {
  serverNow: string;
  epochAt: string;
  seasonNo: number;
  seasonStartsAt: string;
  seasonEndsAt: string;
  seasonElapsedSeconds: number;
  /** Giorno server 0 = lunedì … 6 = domenica. */
  serverDay: number;
  phaseCode: string;
  phaseName: string;
  biologicalDayOfYear: number;
}

export interface WorldStateDto {
  world: { id: string; name: string; status: string; balanceVersion: string; initialCapital: string; taxRate: string };
  clock: WorldClockDto;
  macro: {
    seasonNo: number;
    baseRate: string;
    inflation: string;
    outputGap: string;
    demandIndex: string;
    energyIndex: string;
    laborIndex: string;
  } | null;
  regions: Array<{
    code: string;
    name: string;
    country: string;
    wageIndex: number;
    waterRisk: number;
    vocation: string;
    alphaEnabled: boolean;
    /** v3.5.3: aperta alle nuove aziende (le regioni legacy restano visibili per gli asset esistenti). */
    startable: boolean;
  }>;
  /** v3.5.3 consolidato: cultivar di partenza e regioni aperte in cui sono predominanti. */
  startCultivars: Array<{ code: string; name: string; country: string; use: string; regions: string[] }>;
}

export interface CompanyDto {
  id: string;
  name: string;
  regionCode: string;
  regionName: string;
  status: string;
  createdAt: string;
  cash: {
    ledger: string;
    reserved: string;
    available: string;
    /** Fido (decisione del 27/11/2026). */
    overdraftLimit?: string;
    overdraftUsed?: string;
  };
}

export interface AccountBalanceDto {
  code: string;
  name: string;
  type: 'asset' | 'contra_asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  balance: string;
}

export interface JournalEntryDto {
  id: string;
  eventId: string;
  postingKey: string;
  effectiveAt: string;
  description: string;
  lines: Array<{ accountCode: string; accountName: string; debit: string; credit: string }>;
}

export interface LandQuoteDto {
  templateId: string;
  regionCode: string;
  fertility: string;
  water: string;
  slope: string;
  hectares: number;
  basePricePerHa: string;
  multipliers: { fertility: string; water: string; slope: string };
  landValue: string;
  acquisitionFee: string;
  total: string;
  balanceVersion: string;
}

export interface OutboxEventDto {
  seq: number;
  type: string;
  companyId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

// ---- Milestone 2: agricoltura, inventario, mercato ufficiale ----

const uuid = z.string().uuid();
const hectaresInt = z.coerce.number().int().min(1).max(30);

export const PurchaseLandRequest = z.object({
  templateId: uuid,
  hectares: hectaresInt,
  name: z.string().trim().min(2).max(40).optional(),
});

export const PurchaseOrchardRequest = PurchaseLandRequest.extend({
  cultivarCode: z.string().min(2).max(40),
  systemCode: z.enum(['traditional', 'intensive', 'superintensive']),
  age: z.coerce.number().int().min(10).max(80),
});

export const PlantOrchardRequest = z.object({
  plotId: uuid,
  cultivarCode: z.string().min(2).max(40),
  systemCode: z.enum(['traditional', 'intensive', 'superintensive']),
  age: z.coerce.number().int(),
});

export const GrowerDeliveryRequest = z.object({ facilityId: z.string().uuid(), quantityKg: z.coerce.number().positive().max(1_000_000) });
export type GrowerDeliveryRequest = z.infer<typeof GrowerDeliveryRequest>;

export const MaintenanceRequest = z.object({ code: z.enum(['restore', 'light', 'ordinary', 'extraordinary', 'regeneration']) });
export type MaintenanceRequest = z.infer<typeof MaintenanceRequest>;

export const FarmTaskRequest = z.object({
  orchardId: uuid,
  type: z.enum(['pruning', 'fertilization', 'treatment', 'mulching', 'irrigation', 'monitoring', 'harvest']),
  quantity: z.coerce.number().positive().optional(),
  pruningType: z.enum(['light', 'ordinary', 'intense', 'reform']).optional(),
  treatmentCode: z.string().max(40).optional(),
  m3PerHa: z.coerce.number().positive().optional(),
  method: z.enum(['manual', 'assisted', 'mechanical', 'straddle']).optional(),
  destination: z.enum(['table', 'oil']).optional(),
  productCode: z.enum(['organic', 'mineral', 'flowering', 'growth']).optional(),
  dosePerTree: z.coerce.number().positive().max(100).optional(),
  mode: z.enum(['manual', 'contractor', 'own']).optional(),
  crewSize: z.coerce.number().int().min(1).max(500).optional(),
});
export type FarmTaskRequest = z.infer<typeof FarmTaskRequest>;

/** Mezzi agricoli propri (catalogo v3.0 «Farm Asset»): acquisto in una regione. */
export const FarmEquipmentPurchase = z.object({
  code: z.enum(['tractor_used', 'tractor_compact', 'tractor_pro', 'pruning_kit', 'mulcher', 'atomizer', 'spreader', 'beater', 'shaker', 'straddle_harvester', 'truck']),
  regionCode: z.string().min(2).max(32),
});

export const OfficialTradeRequest = z.discriminatedUnion('side', [
  z.object({ side: z.literal('sell'), lotId: uuid, quantityKg: z.coerce.number().positive(), categoryCode: z.string().min(2).max(32), quoteId: uuid }),
  z.object({ side: z.literal('buy'), plotId: uuid, quantityKg: z.coerce.number().positive(), categoryCode: z.string().min(2).max(32), quoteId: uuid }),
]);

export const OrchardQuoteQuery = z.object({
  regionCode: z.string().min(2).max(32),
  hectares: hectaresInt,
  cultivarCode: z.string().min(2).max(40),
  systemCode: z.enum(['traditional', 'intensive', 'superintensive']),
  age: z.coerce.number().int(),
});

export const NurseryQuoteQuery = z.object({
  hectares: z.coerce.number().positive().max(30),
  cultivarCode: z.string().min(2).max(40),
  systemCode: z.enum(['traditional', 'intensive', 'superintensive']),
  age: z.coerce.number().int(),
});

// ---- Milestone 3: industria ----

export const FacilityRequest = z.object({
  regionCode: z.string().min(2).max(32),
  buildingCode: z.enum(['agri_shed', 'warehouse', 'food_plant']),
  coveredM2: z.coerce.number().int().min(50).max(20000),
  storageM2: z.coerce.number().int().min(0).max(20000),
  name: z.string().trim().min(2).max(40).optional(),
});

export const InstallMachineRequest = z.object({ machineCode: z.string().min(2).max(40), size: z.enum(['S', 'M', 'L', 'XL']).default('M') });

/** v3.1 §2.2: acquisto di fusti alimentari riutilizzabili in quantità. */
export const DrumPurchaseRequest = z.object({ nominal: z.coerce.number().int().refine((n) => [50, 100, 150, 200, 220, 250].includes(n), 'Taglia nominale 50, 100, 150, 200 o 250 kg, oppure fusto rosso da 220 L'),
  count: z.coerce.number().int().min(1).max(2000) });

export const PackagingRequest = z.object({ code: z.string().min(2).max(40), units: z.coerce.number().int().positive().max(1_000_000),
  supplier: z.enum(['local', 'regional', 'national', 'producer', 'international']).optional() });

export const PROCESS_CODES = ['calibration', 'milling', 'table_load', 'debittering', 'fermentation', 'treatment_do', 'treatment_sv', 'container_cleaning', 'bottling', 'transfer', 'crushing', 'pitting', 'pate',
  'seasoning', 'jarring', 'traying', 'bucketing', 'olive_drumming', 'oil_drumming', 'ibc_filling'] as const;

/** v3.5.1 §6.1 — convocazione di un agricoltore: categorie intere (mai singoli calibri o frazioni). */
export const FarmerBookingSchema = z.object({
  facilityId: z.string().uuid(),
  categories: z.enum(['table', 'oil', 'both']),
  terms: z.enum(['immediate', 'credit']).default('credit'),
}).strict();
/** Preventivo di più convocazioni insieme (riepilogo cumulativo §6.2). */
export const FarmerQuoteSchema = z.object({
  facilityId: z.string().uuid(),
  terms: z.enum(['immediate', 'credit']).default('credit'),
  items: z.array(z.object({ farmerId: z.string().uuid(), categories: z.enum(['table', 'oil', 'both']) }).strict()).min(1).max(30),
}).strict();
/** v3.5.1 §8.4 — ordine commerciale di produzione dalla base matura; confezionamento facoltativo. */
export const ProductionOrderSchema = z.object({
  recipe: z.enum(['do_whole', 'do_crushed', 'sv_whole', 'sv_pitted', 'sv_seasoned', 'sv_pate']),
  lotIds: z.array(z.string().uuid()).min(1).max(20),
  quantity: z.coerce.number().positive().optional(),
  machines: z.record(z.string(), z.string().uuid()).optional(),
  oilLotId: z.string().uuid().optional(),
  pack: z.object({
    format: z.string().min(3).max(60), machineId: z.string().uuid().optional(), mode: z.enum(['machine', 'manual', 'contractor']).optional(),
    skuId: z.string().uuid().optional(), cartonSize: z.enum(['S', 'M', 'L']).optional(), quantity: z.coerce.number().int().positive().optional(),
  }).nullable().optional(),
});
export const ProcessRequestSchema = z.object({
  process: z.enum(PROCESS_CODES),
  /** Lotti in ingresso; le fasi in contenitore (deamarizzazione, maturazione, pulizia) lavorano i contenitori scelti. */
  lotIds: z.array(z.string().uuid()).max(20).default([]),
  /** v3.1: fusti o silos della lavorazione (destinazione del carico o contenitori trattati), gruppo omogeneo. */
  containerIds: z.array(z.string().uuid()).max(2000).optional(),
  /** v3.1 §3.1: operatori del carico manuale. */
  operators: z.coerce.number().int().min(1).max(10).optional(),
  /** v3.1 §4: banco manuale (fusti e secchielli non retail), macchina o conto terzi (vaschette). */
  mode: z.enum(['machine', 'manual', 'contractor']).optional(),
  /** v3.1 §3.4: selezione ottica finale della denocciolatura. */
  opticalSelection: z.boolean().optional(),
  quantity: z.coerce.number().positive().optional(),
  /** v2.9 §3: quantità esatta, percentuale o tutte le scorte disponibili all'avvio (snapshot). */
  percent: z.coerce.number().positive().max(100).optional(),
  /** v2.9 §8.2: segmento di lavorazione (costo, capacità, qualità minima). */
  segment: z.enum(['economy', 'standard', 'premium', 'luxury']).optional(),
  /** Olio EVO usato come ingrediente (patè, condite). */
  oilLotId: z.string().uuid().optional(),
  machineId: z.string().uuid().optional(),
  outputLocationId: z.string().uuid().optional(),
  destinationLocationId: z.string().uuid().optional(),
  carrier: z.enum(['contractor', 'own']).optional(),
  allowOverflow: z.boolean().optional(),
  skuId: z.string().uuid().optional(),
  /** Formato di confezionamento (codice prodotto, es. oil_bottle_500); con uno SKU vale quello della referenza. */
  format: z.string().max(40).optional(),
  /** Cartone S/M/L per i prodotti al dettaglio fino a 1 kg (decisione del proprietario). */
  cartonSize: z.enum(['S', 'M', 'L']).optional(),
});

// ---- Milestone 4: commerciale ----

const money = z.union([z.string(), z.number()]).transform((v) => String(v)).refine((v) => /^\d+(\.\d{1,6})?$/.test(v) && Number(v) > 0, 'Prezzo non valido');

export const MarketOrderRequest = z.discriminatedUnion('side', [
  z.object({ side: z.literal('sell'), lotId: uuid, quantity: z.coerce.number().positive(), limitPrice: money, expiresInHours: z.coerce.number().int().min(1).max(168).optional() }),
  z.object({ side: z.literal('buy'), specKey: z.string().min(3).max(60), quantity: z.coerce.number().positive(), limitPrice: money,
    destinationLocationId: uuid, minQuality: z.coerce.number().min(0).max(100).optional(), expiresInHours: z.coerce.number().int().min(1).max(168).optional() }),
]);
export const BrandRequest = z.object({ name: z.string().trim().min(2).max(40) });
export const SkuRequest = z.object({ brandId: uuid, name: z.string().trim().min(2).max(60), packagingCode: z.string().min(3).max(60), productCode: z.string().min(3).max(40).optional(), minQuality: z.coerce.number().min(0).max(100).default(0) });
export const CertificationRequest = z.object({ scope: z.enum(['plot', 'facility']), targetId: uuid, scheme: z.enum(['bio', 'dop']).default('bio') });
export const CampaignRequest = z.object({ brandId: uuid, type: z.string().min(2).max(30), budget: z.coerce.number().positive().max(1_000_000) });
export const DeliveryRequest = z.object({ lots: z.array(z.object({ lotId: uuid, quantity: z.coerce.number().positive().optional() })).min(1).max(20) });
const LotSelector = z.object({ locationId: uuid, productCode: z.string().min(2).max(40), categoryCodes: z.array(z.string().max(32)).max(10).optional() });
export const CalendarRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('farm_task'), startAt: z.string().datetime(), label: z.string().max(80).optional(), request: FarmTaskRequest }),
  z.object({ kind: z.literal('process'), startAt: z.string().datetime(), label: z.string().max(80).optional(), request: z.object({
    process: z.enum(PROCESS_CODES),
    lotIds: z.array(uuid).min(1).max(20).optional(), lotSelector: LotSelector.optional(), containerIds: z.array(uuid).min(1).max(2000).optional(),
    operators: z.coerce.number().int().min(1).max(10).optional(), mode: z.enum(['machine', 'manual', 'contractor']).optional(), format: z.string().max(40).optional(),
    quantity: z.coerce.number().positive().optional(), machineId: uuid.optional(), outputLocationId: uuid.optional(),
    destinationLocationId: uuid.optional(), skuId: uuid.optional(),
  }).refine((r) => (r.lotIds?.length ?? 0) > 0 || !!r.lotSelector || (r.containerIds?.length ?? 0) > 0, 'Indica i lotti, l’ubicazione o i contenitori') }),
]);

// ---- Milestone 5: finanza ----
export const LoanRequest = z.object({ product: z.enum(['mortgage', 'industrial', 'working']), amount: z.coerce.number().positive().max(100_000_000), seasons: z.coerce.number().int().min(1).max(20) });
export const RepayRequest = z.object({ amount: z.coerce.number().positive() });

/** v3.5.1 §11 — tutorial isolato: avvio (o replay) di un percorso e avanzamento del clock del sandbox. */
export const TutorialStartSchema = z.object({ path: z.enum(['A', 'B', 'C', 'D']), restart: z.boolean().optional() }).strict();
export const TutorialAdvanceSchema = z.object({
  minutes: z.coerce.number().int().min(1).max(4320).optional(),
  mode: z.enum(['next_event', 'next_phase']).optional(),
}).strict().refine((b) => (b.minutes === undefined) !== (b.mode === undefined), { message: 'Indica minuti oppure modalità' });

/** v3.5.3 §2 — coda di molitura. */
export const MillingQueueRequest = z.object({
  lotIds: z.array(z.string().uuid()).min(1).max(50),
  priorityMode: z.enum(['manual', 'fefo', 'quality']).optional(),
}).strict();

/** v3.5.5 D2: preventivo per categoria fondiaria e distretto (1–20 lotti in sequenza). */
export const LandQuoteRequest = z.object({
  categoryId: z.string().regex(/^LAND:[a-z_]+:[TIS]:\d+:(XS|S|M|L|XL)$/),
  districtId: z.string().min(3).max(40),
  units: z.number().int().min(1).max(20).default(1),
});
/** v3.5.5 §3: rinnovo; cultivar e tecnologia solo per completare un terreno nudo legacy. */
export const RenewalRequest = z.object({
  cultivarCode: z.string().min(2).max(40).optional(),
  technology: z.enum(['traditional', 'intensive', 'superintensive']).optional(),
});
