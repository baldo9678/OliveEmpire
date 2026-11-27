import type {
  AccountBalanceDto, ApiErrorBody, CompanyDto, JournalEntryDto, LandQuoteDto, UserDto, WorldStateDto,
} from '@olive/shared';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

/**
 * v3.5.1 §11 — mondo delle richieste: pubblico o tutorial isolato. In modalità tutorial ogni chiamata porta
 * l'header di scope e il server risponde con il mondo e il clock del sandbox (stesso motore, stesse schermate).
 * La scelta sopravvive al refresh della scheda (sessionStorage, con ripiego in memoria).
 */
let scope: 'public' | 'tutorial' = (() => { try { return sessionStorage.getItem('oe-scope') === 'tutorial' ? 'tutorial' : 'public'; } catch { return 'public'; } })();
export const getScope = () => scope;
export function setScope(s: 'public' | 'tutorial') {
  scope = s;
  try { sessionStorage.setItem('oe-scope', s); } catch { /* memoria della scheda */ }
}

async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(scope === 'tutorial' ? { 'x-olive-scope': 'tutorial' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.message ?? `Errore ${res.status}`, err?.details);
  }
  return data as T;
}

/** Chiave di idempotenza per un comando: generata una volta per intento utente, riusata nei retry. */
export const newIdempotencyKey = () => crypto.randomUUID();

export interface NotificationDto {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  readAt: string | null;
}

export interface ReconciliationDto {
  ok: boolean;
  unbalancedEntries: number;
  projectionMismatches: Array<{ code: string; projected: string; computed: string }>;
  trialBalance: { debit: string; credit: string };
  balanceSheetOk: boolean;
}

export const api = {
  register: (b: { email: string; password: string; displayName: string; timezone: string }) =>
    request<{ user: UserDto }>('POST', '/auth/register', b),
  login: (b: { email: string; password: string }) => request<{ user: UserDto }>('POST', '/auth/login', b),
  logout: () => request<{ ok: true }>('POST', '/auth/logout', {}),
  me: () => request<{ user: UserDto; company: CompanyDto | null; worldId: string; tutorial?: boolean }>('GET', '/me'),
  worldState: () => request<WorldStateDto & { tutorial?: boolean }>('GET', '/world/state'),
  createCompany: (b: { name: string; cultivarCode?: string; regionCode?: string }, key: string) =>
    request<CompanyDto>('POST', '/companies', b, { 'idempotency-key': key }),
  company: (id: string) => request<CompanyDto>('GET', `/companies/${id}`),
  accounts: (id: string) => request<{ accounts: AccountBalanceDto[] }>('GET', `/companies/${id}/accounts`),
  journal: (id: string) => request<{ entries: JournalEntryDto[] }>('GET', `/companies/${id}/journal`),
  reconciliation: (id: string) => request<ReconciliationDto>('GET', `/companies/${id}/reconciliation`),
  notifications: (id: string) => request<{ notifications: NotificationDto[] }>('GET', `/companies/${id}/notifications`),
  landQuotes: (regionCode: string, hectares: number) =>
    request<{ quotes: LandQuoteDto[] }>('GET', `/catalog/land?regionCode=${encodeURIComponent(regionCode)}&hectares=${hectares}`),
};

// ---------------------------------------------------------------- Milestone 2

export interface FarmCatalog {
  cultivars: Array<{ code: string; name: string; use: string; yieldKgHa: number; oilYield: string; meanFruitWeightG: string; allowedSystems: string[]; tableSuitable: boolean }>;
  plantingSystems: Array<{ code: string; name: string; treesPerHa: number; yieldMultiplier: string; setupCostHa: string; fullProductionYears: number }>;
  nurseryAges: Array<{ age: number; pricePerTree: string; traditionalProductivityPct: number }>;
  rootedAges: number[];
  pruningTypes: Array<{ code: string; name: string; costHa: string; factorCurrent: string; factorNext: string }>;
  treatments: Array<{ code: string; name: string; targets: string[]; efficacy: string; durationHours: number; pricePerUnit: string; labelDose: string; bio: boolean; maxDoseFactor: string; residueFrom: string }>;
  fertilizers: Array<{ code: string; name: string; pricePerKg: string; nutritionMax: number; window: string[]; bio: boolean; organic: boolean }>;
  harvestCrew: { realKgPerWorkerHour: number; workHoursPerGameHour: number; standardCrew: number; minCrew: number; maxPerHa: number; maxCrew: number; adminPerWorker: string };
  fertilizerLimits: { referenceTreesPerHa: number; excessThresholdKg: string; maxDosePerApplication: string; standardDose: string };
  applicationModes: Record<'fertilization' | 'treatment', Array<{ code: string; name: string; costHa: string; capacityPerHour: string; available: boolean }>>;
  harvestMethods: Array<{ code: string; name: string; capacityKgH: number; costPerKg: string; systems: string[]; maxSlope: string }>;
  risks: Array<{ code: string; name: string; kind: string; scope: string }>;
  water: { requirementM3PerHa: Record<string, number>; accountingWindow: string[]; costPerM3: string };
}

export interface OrchardQuoteRow { templateId: string; fertility: string; water: string; slope: string; trees: number; pricePerTree: string; landValue: string; treesValue: string; acquisitionFee: string; careCost: string; careOps: Array<{ code: string; treatmentCode?: string; costPerHa: string }>; total: string }

export interface PlotDto {
  id: string; name: string; regionCode: string; areaHa: string; fertility: string; waterAccess: string; slope: string; irrigationInstalled: boolean;
  grid: { x: number; y: number; w: number; h: number };
  buffer: { id: string; capacityKg: string; usedKg: string };
  orchard: null | {
    id: string; cultivarCode: string; cultivarName: string; systemCode: string; systemName: string; treeCount: number; age: number; origin: string;
    pruning: { lastSeason: number | null; lastType: string | null; eligible: boolean; nextEligibleSeason: number };
    state: null | {
      seasonNo: number; nutrition: number; health: number; vegetativeBalance: number; energyReserves: number; maturity: number;
      water: { requirementMm: number; requirementM3PerHa: number; rainMm: number; irrigationMm: number; expectedRainMm: number; projectedMm: number;
        ratio: number; irrigationNeededMm: number; irrigationNeededM3PerHa: number; windowClosed: boolean };
      potentialKg: number; expectedKg: number; harvestedKg: number; remainingKg: number;
      forecastLowKg: number; forecastHighKg: number; forecastSpread: number; monitored: boolean; cropAvailable: boolean; cropFrozen: boolean;
      factors: Record<string, number>; prevention: Array<{ code: string; efficacy: number; until: string }>;
      outlook: {
        medianFruitWeightG: number; fruitsPerKg: number; calibreShares: Record<string, number>; tableEligibleShare: number; tableSuitable: boolean;
        tableWindowOpen: boolean; expectedOilYield: number;
        methods: Array<{ code: string; name: string; tableQuality: number; oilQuality: number; tableOk: boolean }>;
      };
    };
    diseases: Array<{ type: string; name: string; state: string; detectedAt: string }>;
    activeOperation: { id: string; type: string; status: string } | null;
  };
}

export interface TaskQuote {
  type: string; unit: 'ha' | 'kg'; quantity: number; maxQuantity: number; unitCost: string; estimate: string;
  breakdown: { labor: string; materials: string; machinery: string }; capacityPerHour: number; setupSeconds: number; durationSeconds: number;
  expectedEndAt: string; windowLabel: string; params: { m3PerHa?: number; dosing?: DosingParams;
    equipment?: { implementId: string; implement: string; tractorId: string | null; tractor: string | null; condition: number };
    own?: { possible: boolean; reason: string | null };
    crew?: { size: number; min: number; max: number; standard: number; capacityKgH: number; laborPerKg: string; adminCost: string } }; blocking: { code: string; message: string } | null; warnings: string[];
}

export interface DosingParams {
  productCode: string; dosePerTree: number; suggestedDose: number; maxDose: number; equivalentDose: number; mode: string; trees: number;
  productQuantity: number; productUnit: 'kg' | 'unità'; productCostHa: string; applicationCostHa: string;
  nutritionNow?: number; nutritionGain?: number; excessFactor?: number; efficacy?: number; residuePenalty?: number;
}

export interface TaskRequest { orchardId: string; type: string; quantity?: number; pruningType?: string; treatmentCode?: string; m3PerHa?: number; method?: string; destination?: 'table' | 'oil';
  productCode?: string; dosePerTree?: number; mode?: string; crewSize?: number }

export interface OperationDto {
  id: string; type: string; status: string; blockedReason: string | null; orchardId: string; plotName: string; unit: string;
  authorized: string; processed: string; costEstimate: string; costAccrued: string; startedAt: string; expectedEndAt: string; endedAt: string | null;
  nextTickAt: string | null; payload: Record<string, unknown>; lastOutputs: Array<Record<string, unknown>>;
}

export interface LotDto {
  id: string; productCode: string; categoryCode: string | null; quantityKg: string; reservedKg: string; bookValue: string; quality: number;
  decayPerHour: string; cultivarCode: string | null; harvestSeason: number | null; locationName: string; plotName: string | null;
  attributes: Record<string, unknown>; producedAt: string; tableEligible: boolean; oilEligible: boolean;
  productName: string; unit: 'kg' | 'l' | 'unit'; locationId: string; locationType: 'field_buffer' | 'facility_warehouse' | 'silo' | 'container'; facilityName: string | null;
}

/** v3.5.1 §6.1/§7: idoneità del fresco (dal catalogo del server). */
export interface FreshRules { tableEligibleCalibres: string[]; tableMinQuality: number; oilMinQuality: number }
export interface QuoteDto {
  quoteId: string; categoryCode: string; categoryName: string; price: string; basePrice: string; previousPrice: string | null; quoteTime: string;
  validUntil: string; seasonNo: number; nEffective: number; productionTonsPer1000: string; referenceTonsPer1000: number;
  pool: { buyBudgetKg: string; boughtKg: string; sellStockKg: string; soldKg: string; availableFrom: string } | null;
}

/** v3.5.5 D2: mercato degli appezzamenti per categoria e distretto. */
export interface LandOfferDto { districtId: string; name: string; regionCode: string; lots: number; availableHa: number; antitrustLeftHa: number }
export interface LandCategoryDto {
  categoryId: string; cultivar: string; tech: 'traditional' | 'intensive' | 'superintensive'; age: number; size: string; areaHa: number; basePerHa: number;
  baseTotal: string; counter: number; marginalPrice: string; multiplier: number; fee: string; total: string; offers: LandOfferDto[];
}
export interface LandPurchaseQuoteDto {
  quoteId: string; categoryId: string; districtId: string; units: number; counterFrom: number; expiresAt: string; total: string; careEstimate: string;
  availableHa: number; antitrustLeftHa: number; warnings: string[];
  lines: Array<{ count: number; physical: string; multiplier: number; premium: string; npcPrice: string; fee: string; total: string }>;
}
export interface RenewalDto { plotId: string; cultivar: string; technology: string; hectares: number; perHa: string; cost: string; hours: number; availableAt: string; restartAge: number; replaces: string | null }

export const farmApi = {
  catalog: () => request<FarmCatalog>('GET', '/catalog/farm'),
  landMarket: (p: { cultivar?: string; tech?: string; size?: string }) =>
    request<{ season: number; categories: LandCategoryDto[] }>('GET', `/land/market?${new URLSearchParams(Object.entries(p).filter(([, v]) => v) as Array<[string, string]>)}`),
  landQuote: (b: { categoryId: string; districtId: string; units: number }, key: string) => request<LandPurchaseQuoteDto>('POST', '/land/quotes', b, { 'idempotency-key': key }),
  acceptLandQuote: (id: string, key: string) => request<{ total: string; counter: number }>('POST', `/land/quotes/${id}/accept`, {}, { 'idempotency-key': key }),
  renewalPreview: (plotId: string, b: { cultivarCode?: string; technology?: string }) => request<RenewalDto>('POST', `/plots/${plotId}/renewal/preview`, b),
  renew: (plotId: string, b: { cultivarCode?: string; technology?: string }, key: string) => request<RenewalDto>('POST', `/plots/${plotId}/renewal`, b, { 'idempotency-key': key }),
  irrigation: (plotId: string, key: string) => request<{ cost: string }>('POST', `/plots/${plotId}/irrigation`, {}, { 'idempotency-key': key }),
  plots: () => request<{ plots: PlotDto[]; regionalEvents: Array<{ region: string; type: string; severity: string; startedAt: string }> }>('GET', '/plots'),
  quoteTask: (b: TaskRequest) => request<TaskQuote>('POST', '/farm/tasks/quote', b),
  startTask: (b: TaskRequest, key: string) => request<{ operationId: string }>('POST', '/farm/tasks', b, { 'idempotency-key': key }),
  operations: (active = false) => request<{ operations: OperationDto[]; serverNow: string }>('GET', `/operations${active ? '?active=1' : ''}`),
  stop: (id: string, key: string) => request<unknown>('POST', `/operations/${id}/stop`, {}, { 'idempotency-key': key }),
  resume: (id: string, key: string) => request<unknown>('POST', `/operations/${id}/resume`, {}, { 'idempotency-key': key }),
  inventory: () => request<{ lots: LotDto[]; inTransit?: InTransitDto[]; serverNow: string }>('GET', '/inventory'),
  scrap: (id: string, key: string) => request<{ scrappedValue: string }>('POST', `/inventory/${id}/scrap`, {}, { 'idempotency-key': key }),
  prices: () => request<{ quotes: QuoteDto[]; serverNow: string; rules: FreshRules }>('GET', '/market/official/prices'),
  trade: (b: Record<string, unknown>, key: string) => request<Record<string, string | number>>('POST', '/market/official/trades', b, { 'idempotency-key': key }),
  equipment: () => request<FarmEquipmentList>('GET', '/farm/equipment'),
  buyEquipment: (b: { code: string; regionCode: string }, key: string) => request<{ assetId: string; price: string }>('POST', '/farm/equipment', b, { 'idempotency-key': key }),
};

/** Mezzi agricoli propri (catalogo v3.0 «Farm Asset»). */
export interface FarmEquipmentList {
  equipment: Array<{ id: string; code: string; name: string; role: 'tractor' | 'implement'; task: string | null; method: string | null; regionCode: string;
    capacity: number; unit: string; needsTractor: boolean; price: string; condition: number; capacityFactor: number; state: string; availableAt: string | null;
    workHours: number; ageSeasons: number; busy: { operationId: string; type: string } | null }>;
  catalog: Array<{ code: string; name: string; price: string; lifespanSeasons: number; role: 'tractor' | 'implement'; task?: string; method?: string;
    capacity: number; unit: string; needsTractor?: boolean; initialCondition: number; fuelLph: number }>;
}

// ---------------------------------------------------------------- Milestone 3

export interface IndustryCatalog {
  buildingTypes: Array<{ code: string; name: string; costM2: string; constructionHours: number; food: boolean }>;
  /** Catalogo v3.0: ogni macchina in taglie S/M/L/XL con capacità, prezzo, ingombro, potenza e costo di avvio propri. */
  machines: Array<{ code: string; name: string; kind: 'continuous' | 'batch' | 'storage' | 'container' | 'workstation'; capacityUnit: string; batchHours?: number;
    food: boolean; lifespanSeasons: number; processes: string[];
    variants: Array<{ size: string; capacity: number; price: string; footprintM2: number; powerKw: number; startupCost: string }> }>;
  processingSegments: Record<string, { name: string; costFactor: string; capacityFactor: string; minQuality: number; qualityDelta: number }>;
  packaging: Array<{ code: string; name: string; price: string; design: number; tier: string; formats: string[] }>;
  packingFormats: Record<string, { input: string; perUnit: string; perUnitLabel: string; format: string; process: string; packaging: string[]; pasteurize?: boolean;
    container?: string; channel?: string; carton?: boolean; family?: string; drumNominal?: number | null; manualAllowed?: boolean }>;
  cartonSizes: Record<'S' | 'M' | 'L', { code: string; name: string; per: number; price: string }>;
  processes: Record<string, { name: string; kind: string; machine: string | null; machines: string[]; requires: string[]; inputUnit?: string; labor?: string; other?: string;
    yield?: string; batchHours?: number; minQuality?: number; oilLitresPerKg?: string; pasteurizationPerUnit?: string;
    budgetPerFreshKg?: string; consumablesShare?: string; opticalSelectionPerKg?: string; kgPerOperatorHour?: number; maxOperators?: number;
    contractor?: { capacityKgH?: number; pricePerKg?: string; pricePerUnit?: string; capacityUnitsH?: number; setupSeconds: number }; capacityKgH?: number; lineRequires?: Record<string, string[]> }>;
  /** v3.1: contenitori multifunzione, lavoro manuale e consumabili. */
  containers: { drumOperatingFactor: string; tankOperatingFactor: Record<string, string>;
    drums: Array<{ nominal: number; price: string; tareKg: number; code: string; name: string; usefulKg: number; grossVolumeL: number }> };
  manualWork: { hourlyRate: string; transferKgPerHour: number; units: { bucket: Record<string, number>; drum: Record<string, number> }; station: string };
  consumablePrices: Record<string, { name: string; unit: string; price: string }>;
  washing: { labor: string; other: string };
  products: Array<{ code: string; name: string; unit: string }>;
  installation: { classes: Record<string, { name: string; pct: string; hours: number[] }>; machineClass: Record<string, string>; sizeShare: Record<string, number> };
  maintenance: Array<{ code: string; name: string; pct: string; gain: number; hours: number }>;
}

export interface FacilityQuote { landM2: number; buildingCost: string; landCost: string; total: string; powerKw: number; storageCapacityKg: number; constructionHours: number }

export interface FacilityDto {
  id: string; name: string; regionCode: string; buildingCode: string; foodGrade: boolean; coveredM2: number; storageM2: number; landM2: number;
  powerKw: number; status: 'under_construction' | 'operational'; readyAt: string; usedM2: number; usedKw: number;
  grid: { x: number; y: number; w: number; h: number };
  machines: Array<{ id: string; code: string; size: string; name: string; kind: string; capacity: number; capacityUnit: string; processes: string[];
    /** Catalogo v3.0 §5 / manuale §8: stato operativo, condizione 0–100 e fattore di capacità. */
    state: 'installing' | 'ready' | 'maintenance' | 'broken'; availableAt: string | null; condition: number; capacityFactor: number; workHours: number; installationCost: string;
    activeOperation: { id: string; type: string; status: string; expectedEndAt: string; startedAt: string; authorized: number; processed: number; unit: string;
      blockedReason: string | null; batch: boolean; role: 'main' | 'line' } | null }>;
  silos: Array<{ id: string; assetId: string; name: string; capacityL: number; usedL: number; lot: null | { id: string; oilClass: string; acidityPct: string; quality: number } }>;
  warehouse: { id: string; capacityKg: number; usedKg: number } | null;
  /** v3.1: batterie di silos in vetroresina e gruppi omogenei di fusti, con stato, contenuto e lavoro in corso. */
  containers: { tanks: ContainerDto[]; drums: ContainerDto[]; drumGroups: DrumGroupDto[] };
}
export type ContainerState = 'EMPTY_CLEAN' | 'RAW_STORED' | 'DEBITTERING' | 'DEBITTERED' | 'CURING' | 'CURED_STORED' | 'EMPTY_DIRTY' | 'CLEANING';
export interface ContainerDto {
  id: string; kind: 'tank' | 'drum'; variant: string; seq: number; name: string; state: ContainerState; stateLabel: string; usefulKg: number; grossVolumeL: number;
  tareKg: number; liquidL: number; operatingFactor: number; reservedBy: string | null; locationId: string; assetId: string | null;
  content: { lotId: string; productCode: string; categoryCode: string | null; kg: number; reservedKg: number; quality: number; cultivarCode: string | null; bio: boolean; dop: boolean } | null;
  job: { phase: string; startedAt: string; endsAt: string } | null;
}
export interface DrumGroupDto {
  key: string; variant: string; state: ContainerState; stateLabel: string; productCode: string | null; categoryCode: string | null; cultivarCode: string | null;
  count: number; kg: number; usefulKg: number; minQuality: number | null; ids: string[]; jobEndsAt: string | null; reserved: number;
}

export interface MaintenanceOptions {
  assetId: string; condition: number; ageSeasons: number; structuralLimit: number;
  options: Array<{ code: string; name: string; cost: string; hours: number; conditionAfter: number; gain: number }>;
}


export type ProcessCode = 'calibration' | 'milling' | 'table_load' | 'debittering' | 'fermentation' | 'treatment_do' | 'treatment_sv' | 'container_cleaning' | 'bottling' | 'transfer' | 'crushing' | 'pitting'
  | 'pate' | 'seasoning' | 'jarring' | 'traying' | 'bucketing' | 'olive_drumming' | 'oil_drumming' | 'ibc_filling';
export interface ProcessRequest {
  process: ProcessCode; lotIds: string[]; quantity?: number; machineId?: string; outputLocationId?: string; destinationLocationId?: string; skuId?: string;
  segment?: string; format?: string; oilLotId?: string; cartonSize?: 'S' | 'M' | 'L';
  /** v3.1: contenitori della lavorazione, operatori del carico, modalità manuale/macchina/conto terzi, selezione ottica. */
  containerIds?: string[]; operators?: number; mode?: 'machine' | 'manual' | 'contractor'; opticalSelection?: boolean;
  /** v3.5.3 §13: autocarro proprio e conto terzi per l'eccedenza (solo se autorizzato). */
  carrier?: 'contractor' | 'own'; allowOverflow?: boolean;
}
export interface ProcessQuote {
  process: ProcessCode; name: string; unit: string; quantity: number; maxQuantity: number; unitCost: string; estimate: string; capacityPerHour: number;
  durationSeconds: number; batch: boolean; byContractor: boolean; warnings: string[]; inputs: Array<{ lotId: string; quantity: number }>;
  details?: { mode?: string; containers?: number; operatorHours?: number; costBreakdown?: { consumables: string; labor: string; energy: string; laborHours: number;
    items: Array<{ item: string; name: string; quantity: number; unit: string; cost: string }> } };
  /** v3.5.3 §13: preventivo di trasporto (tipo di spedizione, distanza di gioco, pallet, tempo reale, costo). */
  transport?: { kind: 'internal_local' | 'farm_direct' | 'commercial'; km: number; pallets: number; minutes: number; cost: string; carrier: string };
}
export type SupplierTier = 'local' | 'regional' | 'national' | 'producer' | 'international';
export interface SupplierQuote { tier: SupplierTier; name: string; km: number; goods: number; transport: number; pallets: number; delivered: number; unitDelivered: number;
  etaMinutes: number; discount: number; listPrice: string; available: boolean; quality: number }
export interface InTransitDto { lotId: string; productCode: string; productName: string; unit: string; quantity: number; bookValue: string; destination: string; arriveAt: string; kind: string; km: number; pallets: number; transportCost: string }
export interface LocationDto { id: string; type: string; name: string; ownerName: string | null; capacity: number; unit: string; operational: boolean }

export interface MillingQueueItem { id: string; facilityId: string; lotId: string; position: number; priorityMode: string; status: 'queued' | 'started' | 'cancelled' | 'dropped'; reason: string | null; quantityKg: string; quality: number; cultivarCode: string | null }
export const millingQueueApi = {
  list: () => request<{ queue: MillingQueueItem[] }>('GET', '/milling-queue'),
  enqueue: (facilityId: string, b: { lotIds: string[]; priorityMode?: 'manual' | 'fefo' | 'quality' }, key: string) =>
    request<{ queued: string[]; started: number }>('POST', `/facilities/${facilityId}/milling-queue`, b, { 'idempotency-key': key }),
  cancel: (id: string, key: string) => request<{ cancelled: boolean }>('POST', `/milling-queue/${id}/cancel`, {}, { 'idempotency-key': key }),
  achievements: () => request<{ achievements: Array<{ achievement: string; label: string; threshold: number; prize: string; reachedAt: string }> }>('GET', '/achievements'),
};
export const industryApi = {
  catalog: () => request<IndustryCatalog>('GET', '/catalog/industry'),
  quoteFacility: (b: { regionCode: string; buildingCode: string; coveredM2: number; storageM2: number }) => request<FacilityQuote>('POST', '/facilities/quote', b),
  facilities: () => request<{ facilities: FacilityDto[]; serverNow: string }>('GET', '/facilities'),
  build: (b: { regionCode: string; buildingCode: string; coveredM2: number; storageM2: number; name?: string }, key: string) =>
    request<{ facilityId: string; total: string; readyAt: string }>('POST', '/facilities', b, { 'idempotency-key': key }),
  install: (facilityId: string, machineCode: string, size: string, key: string) =>
    request<{ assetId: string; cost: string; requiredM2: number; installationCost: string; installationHours: number; readyAt: string }>('POST', `/facilities/${facilityId}/machines`, { machineCode, size }, { 'idempotency-key': key }),
  maintenanceOptions: (assetId: string) => request<MaintenanceOptions>('GET', `/machines/${assetId}/maintenance`),
  maintain: (assetId: string, code: string, key: string) =>
    request<{ cost: string; conditionAfter: number; availableAt: string }>('POST', `/machines/${assetId}/maintenance`, { code }, { 'idempotency-key': key }),
  drums: (facilityId: string, b: { nominal: number; count: number }, key: string) =>
    request<{ count: number; nominal: number; cost: string; usefulKgEach: number }>('POST', `/facilities/${facilityId}/drums`, b, { 'idempotency-key': key }),
  packaging: (facilityId: string, b: { code: string; units: number; supplier?: SupplierTier }, key: string) =>
    request<{ units: number; cost: string; goods: string; transport: string; pallets: number; etaMinutes: number; arriveAt: string }>('POST', `/facilities/${facilityId}/packaging`, b, { 'idempotency-key': key }),
  supplierQuotes: (code: string, units: number) => request<{ quotes: SupplierQuote[] }>('GET', `/suppliers/packaging/quotes?code=${encodeURIComponent(code)}&units=${units}`),
  quoteProcess: (b: ProcessRequest) => request<ProcessQuote>('POST', '/processes/quote', b),
  startProcess: (b: ProcessRequest, key: string) => request<{ operationId: string; quote: ProcessQuote }>('POST', '/processes', b, { 'idempotency-key': key }),
  locations: () => request<{ locations: LocationDto[] }>('GET', '/storage-locations'),
  orders: () => request<{ orders: ProductionOrderDto[] }>('GET', '/production-orders'),
  orderQuote: (b: Record<string, unknown>) => request<ProductionOrderQuote>('POST', '/production-orders/quote', b),
  startOrder: (b: Record<string, unknown>, key: string) => request<{ orderId: string }>('POST', '/production-orders', b, { 'idempotency-key': key }),
  resumeOrder: (id: string, key: string) => request<unknown>('POST', `/production-orders/${id}/resume`, {}, { 'idempotency-key': key }),
  growerReturn: (lotId: string, key: string) => request<{ returnedKg: number }>('POST', `/growers/deliveries/${lotId}/return`, {}, { 'idempotency-key': key }),
  areaCheck: (machines: string[], storageM2: number) => request<{ requiredM2: number }>('GET', `/facilities/area-check?machines=${machines.join(',')}&storageM2=${storageM2}`),
};

// ---------------------------------------------------------------- Milestone 4

export interface BookOrder { id: string; side: 'buy' | 'sell'; specKey: string; productCode: string; unit: string; price: string; remaining: number; minQuality: number;
  companyName: string; isNpc: boolean; region: string | null; expiresAt: string; quality: number | null;
  origin: { cultivars: unknown; brand: unknown; packaging: unknown; acidityPct: unknown } | null }
export interface MyOrder { id: string; side: 'buy' | 'sell'; specKey: string; unit: string; price: string; quantity: number; remaining: number; status: string; minQuality: number; createdAt: string; expiresAt: string }
export interface TradeDto { id: string; specKey: string; quantity: number; unit: string; price: string; gross: string; quality: number; executedAt: string; role?: 'buy' | 'sell'; fee?: string; transport?: string }
export interface ReferencePrice { specKey: string; price: string; fundamental: string; quoteTime: string; demand: number; supply: number }
export type OrderRequest =
  | { side: 'sell'; lotId: string; quantity: number; limitPrice: string; expiresInHours?: number }
  | { side: 'buy'; specKey: string; quantity: number; limitPrice: string; destinationLocationId: string; minQuality?: number; expiresInHours?: number };

export interface NetworkDto { level: number; pendingLevel: number | null; readyAt: string | null; reliability: number;
  levels: Array<{ level: number; name: string; cost: string; devHours: number; quantity: number[] }> }
export interface MarketingDto {
  network: NetworkDto;
  brands: Array<{ id: string; name: string; awareness: number; reputation: number;
    skus: Array<{ id: string; name: string; productCode: string; packagingCode: string; tier: string; design: number; minQuality: number; developmentCost: string }> }>;
  campaigns: Array<{ id: string; brandId: string; type: string; budget: string; before: number; after: number; createdAt: string }>;
  catalog: { packaging: Array<{ code: string; tier: string; name: string; price: string; design: number; developmentCost: string }>;
    formats: Array<{ code: string; format: string; perUnitLabel: string; packaging: string[] }>;
    campaignTypes: Array<{ code: string; name: string; min: string; max: string }>; kByLevel: Record<string, number> };
}

export interface CommissionDto {
  id: string; client: string; channel: string; channelName: string; segment: string; regionName: string | null; productCode: string; productName: string; unit: string;
  oilClasses: string[]; oilOrigin?: string | null; oilOriginName?: string | null; categories: string[]; minQuality: number; minDesign: number; minAwareness: number; minNetwork: number; certification: string | null; quantity: number; unitPrice: string; gross: string;
  paymentHours: number; deliveryHours: number; penaltyRate: number; acceptUntil: string; status: string; acceptedAt: string | null; dueAt: string | null; delivered: number;
  penalty: string | null; createdAt: string;
  /** Catalogo v3.0: famiglia, quantità di contenuto (kg o l), sconto volume già applicato, reputazione minima. */
  family: string | null; contentQty: number; volumeDiscount: number; minReputation: number; segmentName: string;
  penaltyTiers: Array<{ minShare: number; rate: number }>;
}
export interface OpportunityDto extends CommissionDto {
  locked: string[]; eligibleStock: number;
  estimate: { unitCost: string; margin: string; transport: string; commercial: string } | null;
}
export interface ContractDto extends CommissionDto { invoices: Array<{ amount: string; dueAt: string; status: string; paidAt: string | null }> }

export interface ScheduledDto { id: string; kind: 'farm_task' | 'process'; label: string; request: Record<string, unknown>; startAt: string; status: string; blockedReason: string | null; operationId: string | null }

interface IncomeDto { revenues: Array<{ code: string; name: string; amount: string }>; revenue: string; cogs: string; grossMargin: string; grossMarginPct: string | null;
  opex: Array<{ code: string; name: string; amount: string }>; opexTotal: string; ebitda: string; ebitdaPct: string | null; depreciation: string; ebit: string; interest: string; taxes: string; netIncome: string }
export interface StatementsDto {
  asOf: string; seasonNo: number | null; income: { season: IncomeDto; total: IncomeDto };
  balanceSheet: { currentAssets: Array<{ code: string; name: string; amount: string }>; fixedAssets: Array<{ code: string; name: string; amount: string }>; accumulatedDepreciation: string;
    liabilities: Array<{ code: string; name: string; amount: string }>; equity: Array<{ code: string; name: string; amount: string }>; currentResult: string;
    totalAssets: string; totalLiabilities: string; totalEquity: string; balanced: boolean };
  cashFlow: { operating: string; investing: string; financing: string };
  receivables: Array<{ id: string; debtor: string; amount: string; dueAt: string }>;
}

const idem = (key: string) => ({ 'idempotency-key': key });
export const commerceApi = {
  book: (spec?: string) => request<{ orders: BookOrder[]; serverNow: string }>('GET', `/market/secondary/book${spec ? `?spec=${encodeURIComponent(spec)}` : ''}`),
  reference: () => request<{ specs: string[]; reference: ReferencePrice[]; trades: TradeDto[] }>('GET', '/market/secondary/reference'),
  myOrders: () => request<{ orders: MyOrder[]; trades: TradeDto[] }>('GET', '/market/secondary/orders'),
  placeOrder: (b: OrderRequest, key: string) => request<{ orderId: string; status: string; trades: Array<{ quantity: number; price: string; gross: string; transport: string }> }>('POST', '/market/secondary/orders', b, idem(key)),
  cancelOrder: (id: string, key: string) => request<{ status: string }>('DELETE', `/market/secondary/orders/${id}`, {}, idem(key)),
  marketing: () => request<MarketingDto>('GET', '/marketing'),
  createBrand: (name: string, key: string) => request<{ brandId: string }>('POST', '/brands', { name }, idem(key)),
  createSku: (b: { brandId: string; name: string; productCode: string; packagingCode: string; minQuality: number }, key: string) => request<{ skuId: string; developmentCost: string }>('POST', '/skus', b, idem(key)),
  campaign: (b: { brandId: string; type: string; budget: number }, key: string) => request<{ awarenessBefore: number; awarenessAfter: number; cost: string }>('POST', '/campaigns', b, idem(key)),
  upgradeNetwork: (key: string) => request<{ level: number; name: string; cost: string; readyAt: string }>('POST', '/networks/upgrade', {}, idem(key)),
  opportunities: () => request<{ network: NetworkDto; opportunities: OpportunityDto[]; serverNow: string }>('GET', '/contracts/opportunities'),
  contracts: () => request<{ contracts: ContractDto[]; serverNow: string }>('GET', '/contracts'),
  accept: (id: string, key: string) => request<{ dueAt: string; gross: string }>('POST', `/contracts/${id}/accept`, {}, idem(key)),
  deliver: (id: string, lots: Array<{ lotId: string; quantity?: number }>, key: string) =>
    request<{ status: string; delivered: number; remaining: number; revenue: string }>('POST', `/contracts/${id}/deliver`, { lots }, idem(key)),
  calendar: () => request<{ scheduled: ScheduledDto[]; serverNow: string }>('GET', '/calendar/operations'),
  schedule: (b: Record<string, unknown>, key: string) => request<{ scheduledId: string; startAt: string; label: string; estimate: string | null; durationSeconds: number | null; warnings: string[] }>('POST', '/calendar/operations', b, idem(key)),
  unschedule: (id: string, key: string) => request<{ status: string }>('DELETE', `/calendar/operations/${id}`, {}, idem(key)),
  statements: () => request<StatementsDto>('GET', '/finance/statements'),
};

// ---------------------------------------------------------------- Milestone 5

export interface LoanQuoteDto { product: string; name: string; rateType: string; rating: string; score: number; provisional: boolean; baseRate: string; spread: string | null;
  rate: string | null; amount: string; seasons: number; installment: string | null; totalInterest: string | null; limit: number; dscr: number | null; blocking: string[] }
export interface FinanceOverviewDto {
  status: string; taxRate: string; macro: { season: number; baseRate: string; inflation: string; outputGap: string };
  administration: { revenue: string; accrued: string; marginalRate: string; nextThreshold: number | null; brackets: Array<{ from: number; to: number | null; rate: string }> };
  structuralCosts: { landPerHa: string; buildingRate: string; electricityPerFacility: string; inspectionsPerFacility: string };
  rating: { score: number; cls: string; provisional: boolean; components: Record<string, number>; debt: number; debtService: number; equity: number };
  creditLine: { rating: string; cap: number; loans: number; fidoGranted: number; fidoRate: number; formula: number; headroom: number; equity: number };
  products: Array<{ code: string; name: string; maxSeasons: number; ltv: string; rateType: string; limit: number }>;
  loans: Array<{ id: string; product: string; name: string; principal: string; outstanding: string; rateType: string; rate: string; spread: string; rating: string; termSeasons: number;
    installmentsLeft: number; status: string; issuedAt: string; suspendedUntil: string | null; nextDueAt: string | null }>;
  installments: Array<{ loanId: string; n: number; dueAt: string; principal: string; interest: string; status: string }>;
  closings: Array<{ season: number; revenue: string; ebitda: string; depreciation: string; pretax: string; lossUsed: string; taxable: string; taxRate: string; tax: string; netIncome: string }>;
  taxes: Array<{ season: number; amount: string; paid: string; dueAt: string }>;
  losses: Array<{ origin: number; remaining: string; expiry: number }>;
}
export const financeApi = {
  overview: () => request<FinanceOverviewDto>('GET', '/finance/overview'),
  quote: (b: { product: string; amount: number; seasons: number }) => request<LoanQuoteDto>('POST', '/loans/quote', b),
  apply: (b: { product: string; amount: number; seasons: number }, key: string) => request<LoanQuoteDto & { loanId: string }>('POST', '/loans/apply', b, { 'idempotency-key': key }),
  repay: (id: string, amount: number, key: string) => request<{ outstanding: string }>('POST', `/loans/${id}/repay`, { amount }, { 'idempotency-key': key }),
  restructure: (key: string) => request<{ status: string; suspendedUntil: string }>('POST', '/finance/restructure', {}, { 'idempotency-key': key }),
};

// ---- Certificazioni (M5)
export interface CertificationDto {
  id: string; scheme: string; scope: 'plot' | 'facility'; targetId: string; targetName: string | null;
  status: 'converting' | 'certified' | 'revoked' | 'lapsed'; startedSeason: number; certifiedFromSeason: number; reason: string | null;
  maintenance: string; createdAt: string; endedAt: string | null;
}
export type CertScheme = 'bio' | 'dop';
export interface CertificationQuoteDto { name: string; scheme: CertScheme; application: string; maintenance: string; conversionSeasons: number }
export const certificationApi = {
  list: () => request<{ certifications: CertificationDto[]; catalog: { bio: { name: string; forbiddenTreatments: string[] }; dop: { name: string; disciplinari: Record<string, string[]> } } }>('GET', '/certifications'),
  quote: (b: { scope: 'plot' | 'facility'; targetId: string; scheme: CertScheme }) => request<CertificationQuoteDto>('POST', '/certifications/quote', b),
  apply: (b: { scope: 'plot' | 'facility'; targetId: string; scheme: CertScheme }, key: string) =>
    request<{ certificationId: string; cost: string; certifiedFromSeason: number }>('POST', '/certifications', b, { 'idempotency-key': key }),
  withdraw: (id: string, key: string) => request<{ status: string }>('POST', `/certifications/${id}/withdraw`, {}, { 'idempotency-key': key }),
};

// ---- Demo a turni (solo server demo locale)
export interface DemoStateDto {
  demo: true; now: string; epoch: string; busy: boolean;
  run: { from: string; target: string; current: string; events: number; startedAt: number } | null;
  last: { from: string; to: string; events: number; seconds: number; error: string | null } | null;
}
export const demoApi = {
  /** null se il server non è in modalità demo. */
  state: async (): Promise<DemoStateDto | null> => {
    try { return await request<DemoStateDto>('GET', '/demo'); } catch { return null; }
  },
  advance: (b: { minutes?: number; until?: string }) => request<DemoStateDto>('POST', '/demo/advance', b),
  premium: (premium: boolean) => request<{ premium: boolean }>('POST', '/demo/premium', { premium }),
};

/** v3.5.1 §8.4 — ordine commerciale di produzione. */
export interface ProductionOrderDto {
  id: string; recipe: string; name: string; status: 'running' | 'paused' | 'completed' | 'cancelled'; currentStep: number; pauseReason: string | null;
  createdAt: string; completedAt: string | null; steps: Array<{ process: string; name: string; status: string; operationId: string | null; outputProduct: string }>;
}
export interface ProductionOrderQuote {
  recipe: string; name: string; note: string; firstStep: ProcessQuote;
  steps: Array<{ process: string; name: string; inputQuantity: number; expectedOutput: number | null; outputProduct: string; quoted: boolean }>;
}

/** v3.5.1 §6 — agricoltori, conferimenti e scadenzario. */
export interface FarmersView {
  season: number; deliveryAt: string; prices: { table: string | null; oil: string | null };
  roster: { size: number; max: number | null; toRenew: number }; search: { cost: string; yield: number };
  credit: { limit: string; exposure: string; available: string; reliability: number; standardAdvance: number };
  farmers: Array<{ roster: { member: boolean; since: number | null; renewed: boolean }; id: string; name: string; region: string; hectares: number; cultivarCode: string; cultivarName: string; harvestMethod: string; tableQuality: number; oilQuality: number;
    tableKg: number; oilKg: number; undersizeKg: number; eligibleShare: number; table: { slot: string; estimate: string | null }; oil: { slot: string; estimate: string | null } }>;
}
export interface ConfermentSchedule {
  bookings: Array<{ id: string; farmer: string; category: string; status: string; expectedKg: number; deliveredKg: number | null; price: string; advanceShare: number; deliverAt: string; invoice: string | null; estimate: string }>;
  payables: Array<{ id: string; farmer: string; amount: string; residual: string; dueAt: string; status: 'open' | 'overdue' | 'paid' }>;
}
export interface CashForecast {
  start: string; overdraftLimit?: string; horizon: string; min: string; minAt: string; minWithoutReceipts: string;
  points: Array<{ at: string; balance: string; label: string; amount: string }>;
}
export interface FarmerQuote {
  kg: number; invoice: string; advance: string; credit: string; classification: string; cashAvailable: string; cashAfterAdvance: string; plafondAvailable: string;
  lines: Array<{ farmerId: string; farmer: string; deliverAt: string; dueAt: string | null;
    categories: Array<{ category: string; kg: number; price: string; invoice: string; advance: string; classificationKg: number; classification: string }> }>;
  forecast: CashForecast; warnings: string[]; blocks: string[];
}
export const farmersApi = {
  list: () => request<FarmersView>('GET', '/farmers'),
  quote: (b: { facilityId: string; terms: string; items: Array<{ farmerId: string; categories: string }> }) => request<FarmerQuote>('POST', '/farmers/quote', b),
  forecast: () => request<CashForecast>('GET', '/cash/forecast'),
  search: (regionCode: string, key: string) => request<{ added: number; cost: string }>('POST', '/farmers/search', { regionCode }, { 'idempotency-key': key }),
  addToRoster: (id: string, key: string) => request<unknown>('POST', `/farmers/${id}/roster`, {}, { 'idempotency-key': key }),
  removeFromRoster: (id: string, key: string) => request<unknown>('POST', `/farmers/${id}/roster/remove`, {}, { 'idempotency-key': key }),
  renewRoster: (key: string) => request<unknown>('POST', '/farmers/roster/renew', {}, { 'idempotency-key': key }),
  schedule: () => request<ConfermentSchedule>('GET', '/conferments'),
  book: (farmerId: string, b: Record<string, unknown>, key: string) => request<unknown>('POST', `/farmers/${farmerId}/bookings`, b, { 'idempotency-key': key }),
  cancel: (id: string, key: string) => request<unknown>('POST', `/conferments/${id}/cancel`, {}, { 'idempotency-key': key }),
  pay: (id: string, key: string) => request<unknown>('POST', `/payables/${id}/pay`, {}, { 'idempotency-key': key }),
};

/** v3.5.1 §11 — tutorial isolato ed enciclopedia contestuale. */
export interface TutorialLesson {
  id: string; path: 'A' | 'B' | 'C' | 'D'; title: string; objective: string; screen: string; highlight: string;
  blocks: { purpose: string; how: string; duration: string; result: string };
  completion: 'observe' | 'commit'; status: 'pending' | 'completed' | 'skipped';
  calc: null | { title: string; note: string; rows: Array<{ label: string; value: string; formula: string }> };
}
export interface TutorialStatus {
  version: string; total: number; lessons: TutorialLesson[];
  paths: Array<{ code: 'A' | 'B' | 'C' | 'D'; name: string; summary: string; lessons: number; done: number }>;
  session: null | { id: string; path: 'A' | 'B' | 'C' | 'D'; pathName: string; worldId: string; companyId: string; virtualNow: string; seasonNo: number; day: number; expiresAt: string; publicNow: string };
}
export const tutorialApi = {
  status: () => request<TutorialStatus>('GET', '/tutorial'),
  start: (path: string, restart = false) => request<{ sessionId: string; virtualNow: string }>('POST', '/tutorial/sessions', { path, ...(restart ? { restart } : {}) }),
  advance: (b: { minutes?: number; mode?: 'next_event' | 'next_phase' }) => request<{ from: string; to: string; events: number }>('POST', '/tutorial/advance', b),
  close: () => request<{ closed: boolean }>('POST', '/tutorial/close', {}),
  complete: (id: string) => request<{ completed: boolean }>('POST', `/tutorial/lessons/${id}/complete`, {}),
  skip: (id: string) => request<{ skipped: boolean }>('POST', `/tutorial/lessons/${id}/skip`, {}),
};
export interface EncyclopediaEntry {
  id: string; kind: string; title: string; synonyms: string[]; purpose: string; howInGame: string; prerequisites: string[]; inputs: string;
  durationFormula: string; outputs: string; qualityEffects: string; costComponents: string[]; commonErrors: string[]; relatedLessons: string[]; recipeVersion: string;
}
export const encyclopediaApi = {
  search: (q: string) => request<{ recipeVersion: string; entries: EncyclopediaEntry[] }>('GET', `/encyclopedia${q ? `?q=${encodeURIComponent(q)}` : ''}`),
};

export interface GuideItem { id: string; level: 'info' | 'warn' | 'alert'; title: string; text: string; screen: string; action: string }
export const guideApi = { list: () => request<{ items: GuideItem[] }>('GET', '/guide') };

/** v3.5.3 consolidato §1.1 — osservatorio del mercato strutturale (Base). */
export interface MarketObservatory {
  season: number; configVersion: string; pricesActive: boolean;
  structural: { oilLitres: number; tableFinishedTons: number; accessibleSplit: { personal: number; shared: number; tenders: number } };
  segments: Array<{ cultivar: string; name: string; oilLitres: number; tableFinishedTons: number; needTons: number; equivHa: number; playerTons: number; playerNextTons: number;
    playerAtSeasonOpenTons: number; npcTons: number; npcCapacityTons: number; playerShare: number; saturation: number; priceFactor: number }>;
  land: Array<{ regionCode: string; totalHa: number; playerHa: number; networkHa: number; availableHa: number }>;
}
export const observatoryApi = { get: () => request<MarketObservatory>('GET', '/market/observatory') };
