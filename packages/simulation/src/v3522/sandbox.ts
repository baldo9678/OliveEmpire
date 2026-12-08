/**
 * M12-A02 — Alpha sandbox: istanti di destinazione del pannello temporale (solo ambienti isolati di sviluppo e playtest).
 * Nessuna durata normativa cambia: l'annata resta `clock.season_real_h`; il pannello sposta soltanto l'orologio virtuale
 * e lo scheduler elabora tutti gli eventi intermedi in ordine.
 */
import type { BalanceRegistry } from '@olive/balance/v3522';
import { seasonPosition, type ClockModel } from './time';

const H = 3_600_000;
export type SandboxStep = 'next_event' | 'hour' | 'day' | 'phase' | 'season';
/** Inizi delle fasi fenologiche di base dell'annata (ore dall'inizio), dal registro `agriculture.phenology`. */
export function phaseStartsH(reg: BalanceRegistry): Array<{ phase: string; startH: number }> {
  const p = reg.param<Record<string, unknown>>('agriculture.phenology');
  return ['rest_h', 'vegetative_h', 'flower_h', 'set_h', 'growth_h', 'mature_h']
    .filter((k) => Array.isArray(p[k])).map((k) => ({ phase: k.replace(/_h$/, ''), startH: (p[k] as number[])[0]! })).sort((a, b) => a.startH - b.startH);
}
/** Istante di destinazione di un passo; `null` se non esiste (nessun evento in coda). */
export function sandboxTarget(step: SandboxStep, i: { clock: ClockModel; epoch: Date; now: Date; reg: BalanceRegistry; nextEventAt: Date | null }): { at: Date; label: string } | null {
  const now = i.now.getTime();
  if (step === 'hour') return { at: new Date(now + H), label: '+1 h' };
  if (step === 'day') return { at: new Date(now + 24 * H), label: '+24 h' };
  if (step === 'next_event') return i.nextEventAt && i.nextEventAt.getTime() > now ? { at: i.nextEventAt, label: 'prossimo evento' } : null;
  const pos = seasonPosition(i.clock, i.epoch, i.now);
  if (step === 'season') return { at: pos.endsAt, label: `inizio dell'annata ${pos.season + 1}` };
  const el = pos.elapsedH.toNumber();
  const nx = phaseStartsH(i.reg).find((p) => p.startH > el + 1e-9);
  return nx ? { at: new Date(pos.startsAt.getTime() + nx.startH * H), label: `fase ${nx.phase}` } : { at: pos.endsAt, label: `inizio dell'annata ${pos.season + 1} (riposo)` };
}
/** Velocità ammesse (ore di gioco per ora reale). */
export const SANDBOX_SPEEDS = [24, 168, 672] as const;
