import { z } from 'zod';

/**
 * Contratto di schema del Balance v3.5.22 (Master §1, schema_version 1). Lo schema descrive forma, tipi e domini;
 * NON contiene valori di gioco. Le sezioni non ancora consumate dal motore v3.5.22 sono validate in forma
 * generica (oggetto, numeri finiti) e verranno tipizzate dalla slice che le adotta, senza cambiare il JSON.
 */

/** 3.5.22.1: recepisce DEC-012, MIG-DISC-07 e P0-02 (approvazioni 2026-11-30). La 3.5.22 resta archiviata e immutabile. */
export const SUPPORTED_VERSION = '3.5.22.17';
/** Release precedenti, immutabili: caricabili solo come snapshot già registrato di un mondo esistente, mai come registro corrente. */
export const HISTORICAL_VERSIONS: readonly string[] = ['3.5.22', '3.5.22.1', '3.5.22.2', '3.5.22.3', '3.5.22.4', '3.5.22.5', '3.5.22.6', '3.5.22.7', '3.5.22.8', '3.5.22.9', '3.5.22.10', '3.5.22.11', '3.5.22.12', '3.5.22.13', '3.5.22.14', '3.5.22.15', '3.5.22.16'];
export const SUPPORTED_SCHEMA_VERSION = 1;

export const REQUIRED_SECTIONS = [
  'meta', 'clock', 'land', 'cultivars', 'agriculture', 'industry', 'property', 'mensa', 'oil', 'packaging',
  'market', 'commercial', 'logistics', 'research', 'management', 'finance', 'progression', 'consortium', 'account',
] as const;
export type SectionName = (typeof REQUIRED_SECTIONS)[number];

const num = z.number().refine(Number.isFinite, 'numero non finito');
const pos = num.refine((n) => n > 0, 'deve essere > 0');
const nonNeg = num.refine((n) => n >= 0, 'deve essere ≥ 0');
const fraction = num.refine((n) => n >= 0 && n <= 1, 'frazione fuori da [0,1]');
const intPos = z.number().int().positive();

export const metaSchema = z.looseObject({
  version: z.string(),
  schema_version: z.number().int(),
  currency: z.literal('EUR'),
  status: z.string(),
  units: z.string(),
  patch_policy: z.string(),
  pending_policy: z.string(),
  pending_notes: z.record(z.string(), z.string().min(1)),
  provisional_values: z.record(z.string(), z.string()),
  implementation_choices: z.array(z.string()),
});

export const clockSchema = z.looseObject({
  season_real_h: pos,
  biological_days: intPos,
  production_tick_min: pos,
  weather_tick_h: pos,
  agriculture_tick_h: pos,
  market_update_h: pos,
  npc_decision_h: pos,
  agri_work_h_day: pos,
  harvest_work_h_day: pos,
  industrial_campaign_h: pos,
  industrial_campaign_shift_by_level: z.array(pos),
  industrial_regular_shift_by_level: z.array(pos),
  premium_schedule_days: pos,
  empty_return_weekday: z.enum(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']),
  empty_return_utc_hour: z.number().int().min(0).max(23).nullable(),
});

export const techLetterSchema = z.enum(['T', 'I', 'S']);

export const landCatalogEntrySchema = z.strictObject({
  sku: z.string().regex(/^[A-Z]+-[TIS]-\d+-\d+$/),
  cultivar: z.string(),
  tecnologia: techLetterSchema,
  eta_acquisto: z.number().int().nonnegative(),
  ha: pos,
  prezzo_base_eur_ha: pos,
});
export type LandCatalogEntry = z.infer<typeof landCatalogEntrySchema>;

export const districtSchema = z.strictObject({
  district_id: z.string().regex(/^[A-Z]{2}-[A-Z]+-\d{2}$/),
  localita: z.string().min(1),
  cultivar: z.string(),
  ha_totali: pos,
  /** 3.5.22.16 (M12-B10): classificazione amministrativa reale; assente negli snapshot precedenti. */
  comune: z.string().min(1).optional(),
  provincia: z.string().min(1).optional(),
  regione: z.string().min(1).optional(),
});
export type District = z.infer<typeof districtSchema>;

export const landSchema = z.looseObject({
  starter_cash: pos,
  starter_ha: pos,
  // Assenti nello snapshot storico 3.5.22 (starter e installazione irrigua non erano ancora decisi); obbligatori dalla 3.5.22.1.
  starter_age_by_tech: z.record(z.string(), z.number().int().positive()).optional(),
  starter_registry_grants: z.array(z.strictObject({ cultivar: z.string(), tech: z.string() })).optional(),
  fee: fraction,
  price_count_coefficient: nonNeg,
  price_count_exponent: pos,
  district_coefficient: nonNeg,
  district_free_threshold: nonNeg,
  company_area_cap: fraction,
  direct_crop_cap: fraction,
  catalog: z.array(landCatalogEntrySchema).min(1),
  districts: z.array(districtSchema).min(1),
  renewal_eur_ha: z.record(z.string(), pos),
  renewal_factor: z.record(z.string(), pos),
  renewal_recommended_age: z.record(z.string(), z.unknown()),
});

export const cultivarSchema = z.strictObject({
  country: z.string().length(2),
  /** Sistemi acquistabili, eventuale nota legacy tra parentesi: "S (I legacy)". */
  systems: z.string().regex(/^[TIS]+( \([TIS] legacy\))?$/),
  yield_T_kg_ha: pos,
  oil_mass_fraction: fraction,
  fresh_table_eur_kg: pos.nullable(),
  fresh_oil_eur_kg: pos,
  fruit_ref_g: pos,
  q_table: num.nullable(),
  q_oil: num,
});
export type Cultivar = z.infer<typeof cultivarSchema>;

const ageCurve = z.array(z.tuple([nonNeg, nonNeg])).min(2);
export const techProfileSchema = z.looseObject({ density_ha: pos, yield_factor: pos, drought_factor: pos, age_curve: ageCurve });

export const machineFamilySchema = z.strictObject({
  entry_eur: pos,
  nominal_capacity: z.array(pos),
  capacity_unit: z.enum(['kg/work_h', 'L/work_h', 'kg/batch']),
  area_m2: z.array(pos).nullable(),
  area_anchors: z.record(z.string().regex(/^\d+$/), pos).nullable(),
  process_eur_per_input: z.array(pos).nullable(),
  reference_process_eur: pos.nullable(),
  life_work_h: pos,
  maintenance_fraction: fraction,
});
export type MachineFamily = z.infer<typeof machineFamilySchema>;

export const industrySchema = z.looseObject({
  level_count: intPos,
  upgrade_growth: nonNeg,
  upgrade_duration_real_h: z.array(nonNeg),
  price_count_coefficient: nonNeg,
  price_count_exponent: pos,
  secondary_cost_factor: z.array(pos),
  machines: z.record(z.string().regex(/^[A-Z]{2}$/), machineFamilySchema),
  silo: z.looseObject({ tanks_per_block: intPos, capacity_t_each: z.array(pos), cumulative_eur: z.array(pos) }),
});

const points = z.array(z.tuple([nonNeg, nonNeg])).min(2);
/** 3.5.22.10: P0-21 approvato (normalizzazione dei sotto-punteggi) e prodotto per finalità. Nelle release storiche resta null. */
export const ratingNormalizationSchema = z.object({
  punctuality_late_ramp_h: pos, punctuality_unpaid_score: nonNeg, punctuality_no_obligation_score: nonNeg,
  dscr_points: points, no_debt_service_score: nonNeg, equity_ratio_points: points, max_class_change_per_annata: intPos,
});
export const financeSchema = z.looseObject({
  tax_rate: fraction, tax_loss_carry_annate: intPos,
  rating_function_normalization: ratingNormalizationSchema.nullable(),
  purpose_product: z.record(z.string(), z.enum(['realestate', 'equipment'])).optional(),
});

const genericSection = z.record(z.string(), z.unknown());

export const balanceSchema = z.looseObject({
  meta: metaSchema,
  clock: clockSchema,
  land: landSchema,
  cultivars: z.record(z.string(), cultivarSchema),
  agriculture: z.looseObject({
    tech: z.record(techLetterSchema, techProfileSchema),
    harvest_maturity: z.object({
      table: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]).refine(v => Math.abs(v.reduce((a, b) => a + b, 0) - 1) < 1e-9, "La somma delle quote mensa deve essere 1"),
      oil: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]).refine(v => Math.abs(v.reduce((a, b) => a + b, 0) - 1) < 1e-9, "La somma delle quote olio deve essere 1")
    }).optional()
  }),
  industry: industrySchema,
  property: genericSection,
  mensa: genericSection,
  oil: genericSection,
  packaging: genericSection,
  market: genericSection,
  commercial: genericSection,
  logistics: genericSection,
  research: genericSection,
  management: genericSection,
  finance: financeSchema,
  progression: genericSection,
  consortium: genericSection,
  account: genericSection,
});
export type BalanceDocument = z.infer<typeof balanceSchema>;
