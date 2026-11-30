import type { Maybe as _M } from './api';

/** Specchio dei DTO del server (packages/database/src/services/v3522/land.ts e agronomy.ts). Nessun calcolo di dominio nel client. */
export type Availability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string };
export type { _M };

export interface PlotDto {
  id: string; districtId: string; locality: string; sku: string; cultivar: string; tech: string; ha: string; plants: number;
  purchaseAge: number; biologicalAge: number; origin: string; acquiredSeasonNo: number;
  health: string; fertility: string; reserves: string; stateSeasonNo: number;
  potentialKg: string; matureKg: string; potentialShare: string; ageHealthMultiplier: string;
}
export interface PlotsResponse {
  plots: PlotDto[];
  summary: { plots: number; ha: string; plants: number; byTech: Record<string, string> };
  starterLand: { status: string; reason: string | null; choice: { districtId: string; cultivar: string; tech: string } | null };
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
  sections: { water: { status: 'unavailable'; reason: string }; forecast: { status: 'unavailable'; reason: string }; treatments: { status: 'blocked' | 'empty'; blockers: Blocker[]; passes: number } };
  history: Array<{ type: string; at: string; label: string }>;
  compatibleActions: Array<{ key: string; label: string; enabled: boolean; reason: string | null }>;
}
export interface PassRef { passId: string; sku: string; annualShare: string; startH: number; endH: number; referenceKg: string; referenceMaterialEur: string }
export interface TreatmentsOverview {
  scheduler: { status: 'blocked'; blockers: Blocker[] }; quote: { status: 'unavailable'; reason: string };
  plots: Array<{ plotId: string; sku: string; cultivar: string; tech: string; ha: string; plants: number; kgPerPlantProfile: Record<string, number> | null; passes: PassRef[] }>;
  products: Array<{ sku: string; eurKgList: string }>;
  phytosanitary: Array<{ id: string; eurKg: string; doseKgHa: string; protectionH: number; efficacy: string }>;
}
export interface MachineDto {
  id: string; asset: string; tier: string; capexEur: string; lifeYears: number; powerCv: number | null; tractorMin: string | null;
  hourlyEur: Availability<string>; capacityPerWorkH: Availability<string>; tank: Availability<number> | null; maintenanceAnnualEur: string;
}
export interface MachinePark { catalog: MachineDto[]; owned: unknown[]; purchase: { status: 'unavailable'; reason: string }; maintenanceAssetFraction: string }
