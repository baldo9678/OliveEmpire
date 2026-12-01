/**
 * Codici errore strutturati (§19). Ogni comando mutante restituisce un codice azionabile
 * e, dove utile, lo stato corrente — mai un generico "failure".
 */
export const ErrorCodes = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'COMPANY_ALREADY_EXISTS',
  'COMPANY_NAME_TAKEN',
  'STARTER_ALREADY_CHOSEN',
  'REGION_NOT_AVAILABLE',
  'IDEMPOTENCY_KEY_REUSED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'INSUFFICIENT_FUNDS',
  'NO_STOCK',
  'NO_CAPACITY',
  'INVALID_SEASON',
  'PRUNING_COOLDOWN',
  'PREMIUM_REQUIRED',
  'QUOTE_EXPIRED',
  'LAND_CAP_EXCEEDED',
  'SKU_NOT_PURCHASABLE',
  'PARAMETER_PENDING',
  'STARTER_LAND_BLOCKED',
  'IRRIGATION_ALREADY_INSTALLED',
  'RESOURCE_BUSY',
  'DISTRICT_MISMATCH',
  'INCOMPATIBLE_TRACTOR',
  'PARTIAL_PLAN',
  'IRRIGATION_NOT_INSTALLED',
  'CONTRACT_INELIGIBLE',
  'RULE_RETIRED',
  'UNBALANCED_ENTRY',
  'WORLD_NOT_ACTIVE',
  'ACTION_BLOCKED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ErrorCodes)[number];

export const ErrorHttpStatus: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  INVALID_CREDENTIALS: 401,
  COMPANY_ALREADY_EXISTS: 409,
  COMPANY_NAME_TAKEN: 409,
  STARTER_ALREADY_CHOSEN: 409,
  REGION_NOT_AVAILABLE: 422,
  IDEMPOTENCY_KEY_REUSED: 409,
  IDEMPOTENCY_KEY_REQUIRED: 422,
  INSUFFICIENT_FUNDS: 409,
  NO_STOCK: 409,
  NO_CAPACITY: 409,
  INVALID_SEASON: 409,
  PRUNING_COOLDOWN: 409,
  PREMIUM_REQUIRED: 403,
  QUOTE_EXPIRED: 409,
  LAND_CAP_EXCEEDED: 409,
  SKU_NOT_PURCHASABLE: 409,
  PARAMETER_PENDING: 409,
  STARTER_LAND_BLOCKED: 409,
  IRRIGATION_ALREADY_INSTALLED: 409,
  RESOURCE_BUSY: 409,
  DISTRICT_MISMATCH: 422,
  INCOMPATIBLE_TRACTOR: 422,
  PARTIAL_PLAN: 409,
  IRRIGATION_NOT_INSTALLED: 409,
  CONTRACT_INELIGIBLE: 409,
  RULE_RETIRED: 410,
  UNBALANCED_ENTRY: 500,
  WORLD_NOT_ACTIVE: 409,
  ACTION_BLOCKED: 409,
  INTERNAL_ERROR: 500,
};

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
  get httpStatus(): number {
    return ErrorHttpStatus[this.code];
  }
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}
