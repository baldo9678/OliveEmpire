/** Client HTTP del motore 3.5.22. Nessuna logica di dominio: il server è autoritativo. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>) { super(message); }
}

export async function request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method, credentials: 'include',
    headers: body !== undefined || extraHeaders ? { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(extraHeaders ?? {}) } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.message ?? `Errore ${res.status}`, err?.details);
  }
  return data as T;
}
export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) => request<T>('POST', path, body ?? {}, headers);

// ---- tipi dei read model (specchio dei DTO del server: services/v3522/shell.ts e routes-v3522.ts) ----
export type Maybe<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string };
export interface OnboardingState {
  companyId: string;
  starter: { districtId: string; cultivar: string; tech: string; chosenAt: string } | null;
  starterLandStatus: 'not_chosen' | 'choice_recorded_land_blocked' | 'assigned';
  tutorialStatus: 'pending' | 'completed' | 'skipped'; tutorialStep: number; completedAt: string | null;
  nextStep: 'OE-041' | 'OE-042' | null;
}
export interface Me {
  user: { id: string; email: string; displayName: string }; engine: string; worldId: string;
  company: { id: string; name: string } | null; onboarding: OnboardingState | null; nextRoute: string;
}
export interface ShellSummary {
  serverNow: string; company: { id: string; name: string };
  cash: { ledger: string; reserved: string; available: string }; credit: { status: 'unavailable'; reason: string };
  season: { number: number; startsAt: string; endsAt: string; elapsedRealH: string; simulatedMonth: number; monthsPerYear: number };
  unreadNotifications: number;
}
export interface NotificationRow { id: string; type: string; message: string; createdAt: string; readAt: string | null }
export interface Dashboard {
  summary: ShellSummary;
  kpis: { netWorth: Maybe<string>; revenue: Maybe<string>; profit: Maybe<string>; xp: Maybe<string> };
  activities: { id: string; kind: string; state: string; startsAt: string; endsAt: string | null }[];
  alerts: NotificationRow[]; onboarding: OnboardingState; pendingParameters: number;
}
export interface StarterTechOption {
  tech: string; densityPerHa: number | null; plantsOnStarterArea: number | null; skus: string[];
  kind: 'catalog_sku' | 'registry_grant'; initialAge: number;
}
export interface StarterDistrict { districtId: string; locality: string; cultivar: string; options: StarterTechOption[]; available: boolean; unavailableReason: string | null }
export interface StarterCatalog {
  balanceVersion: string; starterCash: string; starterHa: number; countries: { code: string; districts: StarterDistrict[] }[];
  landAssignment: { status: 'on_choice'; ha: number };
}
export interface WorldState { engine: string; serverNow: string; season: { number: number; startsAt: string; endsAt: string }; balanceVersion: string }
