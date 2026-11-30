import { closeExpiredTutorials, drainDue, ensureRecurringForAllWorlds, seasonHandlers, simulationHandlers, type HandlerRegistry, type Pool } from '@olive/database';
import type { Clock } from '@olive/simulation';
import { CODE_ENGINE_VERSION } from '@olive/database';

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
  /** Versione di motore dei mondi elaborati (M01-a). Default: motore del codice in esecuzione. */
  engineVersion?: string;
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
    this.engine = opts.engineVersion ?? CODE_ENGINE_VERSION;
    // Gli handler di questo pacchetto implementano solo il motore del codice: mai applicarli ad altri motori.
    if (this.engine !== CODE_ENGINE_VERSION && !opts.handlers) {
      throw new Error(`Worker con handler del motore ${CODE_ENGINE_VERSION} non può elaborare mondi del motore ${this.engine}`);
    }
  }

  private readonly engine: string;

  private lastEnsure = 0;

  async runOnce(): Promise<number> {
    // Catene periodiche sempre presenti (dopo un crash o per mondi appena creati).
    const now = this.opts.clock.now().getTime();
    if (now - this.lastEnsure >= 60_000 || this.lastEnsure === 0) {
      await ensureRecurringForAllWorlds(this.opts.pool, this.opts.clock.now(), this.engine);
      await closeExpiredTutorials(this.opts.pool, this.opts.clock.now(), this.engine); // stesso clock delle API che creano le sessioni
      this.lastEnsure = now;
    }
    const { processed, results } = await drainDue(this.opts.pool, this.handlers, {
      workerId: this.opts.workerId,
      now: this.opts.clock.now(),
      leaseSeconds: this.opts.leaseSeconds,
      maxEvents: 500,
      engineVersion: this.engine,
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
