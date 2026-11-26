import { many, type Pool } from '@olive/database';
import type { OutboxEventDto } from '@olive/shared';
import type { WebSocket } from 'ws';

interface Sub {
  socket: WebSocket;
  companyId: string | null;
}

interface OutboxRow {
  seq: string;
  type: string;
  company_id: string | null;
  payload: Record<string, unknown>;
  created_at: Date;
}

/**
 * Fan-out degli eventi dell'outbox ai client WebSocket (§19). Solo eventi già committati.
 * Ogni messaggio ha `seq`: il client che rileva un buco (o si riconnette) ricarica lo snapshot
 * via REST e chiede il backlog con `{ "type": "resume", "since": <seq> }`.
 *
 * Le sequenze bigserial possono diventare visibili fuori ordine fra transazioni concorrenti:
 * la finestra di rilettura (`RESCAN`) e l'insieme dei seq già visti evitano di perdere eventi.
 */
export class OutboxHub {
  private subs = new Set<Sub>();
  private timer: NodeJS.Timeout | null = null;
  private watermark = 0n;
  private seen = new Set<string>();
  private static RESCAN = 500n;
  private initialized = false;

  constructor(private readonly pool: Pool, private readonly worldId: string) {}

  start(intervalMs = 500): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll().catch((e) => console.error('[outbox] poll', e.message)), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const s of this.subs) s.socket.close(1001, 'server shutdown');
    this.subs.clear();
  }

  attach(socket: WebSocket, companyId: string | null): void {
    const sub: Sub = { socket, companyId };
    this.subs.add(sub);
    socket.on('close', () => this.subs.delete(sub));
    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; since?: number };
        if (msg.type === 'resume' && Number.isFinite(msg.since)) void this.sendBacklog(sub, BigInt(Math.max(0, Math.floor(msg.since!))));
      } catch {
        /* messaggio ignorato */
      }
    });
    socket.send(JSON.stringify({ type: 'hello', companyId }));
  }

  private visible(row: { company_id: string | null }, sub: Sub): boolean {
    return row.company_id === null || row.company_id === sub.companyId;
  }

  private toDto(r: OutboxRow): OutboxEventDto {
    return { seq: Number(r.seq), type: r.type, companyId: r.company_id, payload: r.payload, createdAt: new Date(r.created_at).toISOString() };
  }

  private async sendBacklog(sub: Sub, since: bigint): Promise<void> {
    const rows = await many<OutboxRow>(
      this.pool,
      `SELECT seq, type, company_id, payload, created_at FROM outbox
        WHERE world_id = $1 AND seq > $2 AND (company_id IS NULL OR company_id = $3)
        ORDER BY seq LIMIT 1000`,
      [this.worldId, since.toString(), sub.companyId],
    );
    for (const r of rows) sub.socket.send(JSON.stringify({ type: 'event', event: this.toDto(r) }));
    sub.socket.send(JSON.stringify({ type: 'resumed', count: rows.length }));
  }

  /** Una passata di polling. Esposto per i test. */
  async poll(): Promise<OutboxEventDto[]> {
    if (!this.initialized) {
      const r = await many<{ max: string | null }>(this.pool, 'SELECT max(seq) AS max FROM outbox WHERE world_id = $1', [this.worldId]);
      this.watermark = BigInt(r[0]?.max ?? 0);
      this.initialized = true;
      return [];
    }
    const from = this.watermark > OutboxHub.RESCAN ? this.watermark - OutboxHub.RESCAN : 0n;
    const rows = await many<OutboxRow>(
      this.pool,
      `SELECT seq, type, company_id, payload, created_at FROM outbox WHERE world_id = $1 AND seq > $2 ORDER BY seq LIMIT 2000`,
      [this.worldId, from.toString()],
    );
    const fresh = rows.filter((r) => !this.seen.has(r.seq) && BigInt(r.seq) > from);
    const delivered: OutboxEventDto[] = [];
    for (const r of fresh) {
      if (BigInt(r.seq) <= this.watermark - OutboxHub.RESCAN) continue;
      this.seen.add(r.seq);
      if (BigInt(r.seq) > this.watermark) this.watermark = BigInt(r.seq);
      const dto = this.toDto(r);
      delivered.push(dto);
      for (const s of this.subs) if (this.visible(r, s)) s.socket.send(JSON.stringify({ type: 'event', event: dto }));
    }
    if (fresh.length) {
      await this.pool.query('UPDATE outbox SET published_at = now() WHERE seq = ANY($1::bigint[]) AND published_at IS NULL', [
        fresh.map((r) => r.seq),
      ]);
    }
    // Pulizia dei seq sotto la finestra di rilettura.
    for (const s of this.seen) if (BigInt(s) <= this.watermark - OutboxHub.RESCAN) this.seen.delete(s);
    return delivered;
  }
}
