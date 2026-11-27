import { closeExpiredTutorials, drainDue, ensureRecurringForAllWorlds, seasonHandlers, simulationHandlers, type HandlerRegistry, type Pool } from '@olive/database';
import type { Clock } from '@olive/simulation';

/** Registro degli handler di dominio. Le milestone successive aggiungono i propri tipi qui. */
export function defaultHandlers(): HandlerRegistry {
  return { ...seasonHandlers, ...simulationHandlers };
}

export interface WorkerOptions {
  pool: Pool;
  clock: Clock;
  workerId: string;
  pollMs: number;
  leaseSeconds: number;
  handlers?: HandlerRegistry;
  log?: (m: string) => void;
}

/**
 * Worker persistente: processa gli eventi dovuti in ordine logico, poi attende.
 * Più istanze possono girare in parallelo (claim con SKIP LOCKED + lease).
 */
export class Worker {
  private stopped = false;
  private loop: Promise<void> | null = null;
  private readonly handlers: HandlerRegistry;
  constructor(private readonly opts: WorkerOptions) {
    this.handlers = opts.handlers ?? defaultHandlers();
  }

  private lastEnsure = 0;

  async runOnce(): Promise<number> {
    // Catene periodiche sempre presenti (dopo un crash o per mondi appena creati).
    const now = this.opts.clock.now().getTime();
    if (now - this.lastEnsure >= 60_000 || this.lastEnsure === 0) {
      await ensureRecurringForAllWorlds(this.opts.pool, this.opts.clock.now());
      await closeExpiredTutorials(this.opts.pool, this.opts.clock.now()); // stesso clock delle API che creano le sessioni
      this.lastEnsure = now;
    }
    const { processed, results } = await drainDue(this.opts.pool, this.handlers, {
      workerId: this.opts.workerId,
      now: this.opts.clock.now(),
      leaseSeconds: this.opts.leaseSeconds,
      maxEvents: 500,
    });
    if (processed > 0) this.opts.log?.(`[worker ${this.opts.workerId}] ${processed} eventi: ${JSON.stringify(results)}`);
    return processed;
  }

  start(): void {
    if (this.loop) return;
    this.loop = (async () => {
      while (!this.stopped) {
        try {
          const n = await this.runOnce();
          if (n === 0) await sleep(this.opts.pollMs);
        } catch (e) {
          this.opts.log?.(`[worker ${this.opts.workerId}] errore ciclo: ${(e as Error).message}`);
          await sleep(this.opts.pollMs * 5);
        }
      }
    })();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
