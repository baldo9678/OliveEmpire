import type { Maybe as _M } from './api';

/** Specchio dei DTO del server (packages/database/src/services/v3522/land.ts e agronomy.ts). Nessun calcolo di dominio nel client. */
export type Availability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string };
export type { _M };

export interface PlotDto {
  id: string; districtId: string; locality: string; sku: string | null; cultivar: string; tech: string; ha: string; plants: number;
  purchaseAge: number; biologicalAge: number; origin: string; acquiredSeasonNo: number;
  health: string; fertility: string; reserves: string; stateSeasonNo: number;
  potentialKg: string; matureKg: string; potentialShare: string; ageHealthMultiplier: string;
}
export interface PlotsResponse {
  plots: PlotDto[];
  summary: { plots: number; ha: string; plants: number; byTech: Record<string, string> };
  starterLand: { status: string; reason: string | null; choice: { districtId: string; cultivar: string; tech: string } | null; grant: StarterGrantDto | null };
}
export interface DistrictDto {
  districtId: string; country: string; locality: string; cultivar: string; nominalHa: number;
  controlledHa: string; saturation: string; companyHa: string; companyShare: string; companyAreaCap: string; skuCount: number; purchasableSkuCount: number;
}
export interface LandQuoteDto {
  sku: string; districtId: string; cultivar: string; tech: string; purchaseAge: number; ha: string; countBefore: number;
  baseLotEur: string; countFactor: string; districtFactor: string; priceEur: string; feeEur: string; totalEur: string;
  saturationBefore: string; saturationAfter: string; companyShareBefore: string; companyShareAfter: string;
  cashAvailableEur: string; affordable: boolean;
  constraints: { companyAreaCap: { status: 'ok' | 'exceeded'; share: string; cap: string }; directCropCap: { status: 'not_evaluable'; cap: string; reason: string } };
  blocked: { code: string; reason: string } | null; quoteToken: string;
}
export interface CatalogRowDto {
  sku: string; cultivar: string; tech: string; purchaseAge: number; ha: string; basePricePerHa: string; purchasable: boolean; notPurchasableReason: string | null;
  plants: number; potentialKg: string; potentialShare: string; quote: LandQuoteDto | null;
}
export interface DistrictCatalog { district: DistrictDto; rows: CatalogRowDto[] }
export interface PurchaseResult { purchaseId: string; plotId: string; created: boolean; totalEur: string; quote: LandQuoteDto }

export interface Blocker { key: string; reason: string }
export interface AgronomyFolder {
  plot: PlotDto;
  biology: { initialHealth: number; healthFloor: number; initialFertility: number; fertilityFloor: number; initialReserves: number };
  sections: {
    water: Availability<{ seasonNo: number; soilWaterMm: string; rainMm: string; irrigationMm: string; etMm: string; overflowMm: string; floweringCoverage: string | null; summerCoverage: string | null; waterCostEur: string; provenance: string }>;
    forecast: Availability<{ yieldKg: string; harvestedKg: string; harvestableKg: string; weightG: string; potentialKg: string; note: string }>;
    treatments: { status: 'available' | 'empty'; blockers: Blocker[]; passes: number };
  };
  irrigation: IrrigationDto;
  history: Array<{ type: string; at: string; label: string }>;
  compatibleActions: Array<{ key: string; label: string; enabled: boolean; reason: string | null }>;
  harvestWindows?: { table: HarvestWindow | null; oil: HarvestWindow };
}
export interface PassRef { passId: string; sku: string; annualShare: string; startH: number; endH: number; referenceKg: string; referenceMaterialEur: string }
export interface TreatmentsOverview {
  scheduler: { status: 'available'; note: string }; quote: { status: 'available'; endpoint: string };
  plots: Array<{ plotId: string; sku: string | null; cultivar: string; tech: string; ha: string; plants: number; kgPerPlantProfile: Record<string, number> | null; passes: PassRef[] }>;
  products: Array<{ sku: string; eurKgList: string }>;
  phytosanitary: Array<{ id: string; eurKg: string; doseKgHa: string; protectionH: number; efficacy: string }>;
}
export interface MachineDto {
  id: string; asset: string; tier: string; capexEur: string; lifeYears: number; powerCv: number | null; tractorMin: string | null;
  hourlyEur: Availability<string>; capacityPerWorkH: Availability<string>; tank: Availability<number> | null; maintenanceAnnualEur: string;
}
export interface MachinePark { catalog: MachineDto[]; owned: Array<{ id: string; machineId: string; asset: string; tier: string | null; districtId: string; capexEur: string; bookValueEur: string; depreciatedEur: string; lifeAnnate: number }>; purchase: { status: 'available'; endpoint: string }; maintenanceAssetFraction: string }

export interface IrrigationDto { status: 'none' | 'installing' | 'installed'; capexEur: string | null; durationRealH: string | null; startedAt: string | null; readyAt: string | null; installedAt: string | null }
export interface IrrigationQuote {
  plotId: string; districtId: string; ha: string; status: 'none' | 'installing' | 'installed'; capexEur: string | null; durationRealH: string | null;
  readyAtIfStartedNow: string | null; cashAvailableEur: string; affordable: boolean; blocked: { code: string; reason: string } | null; quoteToken: string;
}
export interface StarterGrantDto {
  plotId: string; kind: 'catalog_sku' | 'registry_grant'; sku: string | null; districtId: string; cultivar: string; tech: string; ha: string; initialAge: number; seasonNo: number;
  bookValueEur: string; referenceValueEur: string | null;
}
/** Etichetta del terreno: SKU del catalogo oppure «Concessione starter» (la concessione dal registro non è uno SKU). */
export const plotLabel = (p: { sku: string | null }): string => p.sku ?? 'Concessione starter';

export interface HarvestWindow { compatibleMethods?: string[]; maturity?: string; transitions?: [string, string]; fromH: number; toH: number; from: string; to: string; status: 'not_yet' | 'open' | 'closed' }
