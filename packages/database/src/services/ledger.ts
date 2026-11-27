import { chartOfAccounts } from '@olive/balance';
import { DomainError, type AccountBalanceDto, type JournalEntryDto } from '@olive/shared';
import { D, normalizePosting, type PostingDraft } from '@olive/simulation';
import { overdraftLimit } from './context';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';

/** Crea il piano dei conti per una nuova azienda (idempotente). */
export async function ensureChartOfAccounts(tx: Tx, worldId: string, companyId: string): Promise<void> {
  for (const a of chartOfAccounts) {
    await tx.query(
      `INSERT INTO accounts(world_id, company_id, code, type, name) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (company_id, code) DO NOTHING`,
      [worldId, companyId, a.code, a.type, a.name],
    );
  }
}

export interface PostResult {
  entryId: string;
  /** false se la registrazione esisteva già (replay idempotente). */
  created: boolean;
}

/**
 * Registra una scrittura in partita doppia. Idempotente su (company, event, posting_key):
 * un replay con le stesse righe restituisce la registrazione esistente; un replay con righe
 * diverse è un errore (mai sovrascrivere il ledger).
 */
export async function postEntry(tx: Tx, draft: PostingDraft): Promise<PostResult> {
  const lines = normalizePosting(draft);
  const company = await one<{ world_id: string }>(tx, 'SELECT world_id FROM companies WHERE id = $1', [draft.companyId]);

  const inserted = await maybeOne<{ id: string }>(
    tx,
    `INSERT INTO journal_entries(world_id, company_id, event_id, posting_key, effective_at, description)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (company_id, event_id, posting_key) DO NOTHING
     RETURNING id`,
    [company.world_id, draft.companyId, draft.eventId, draft.postingKey, draft.effectiveAt, draft.description],
  );

  if (!inserted) {
    const existing = await one<{ id: string }>(
      tx,
      'SELECT id FROM journal_entries WHERE company_id = $1 AND event_id = $2 AND posting_key = $3',
      [draft.companyId, draft.eventId, draft.postingKey],
    );
    const prevLines = await many<{ code: string; debit: string; credit: string }>(
      tx,
      `SELECT a.code, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id = l.account_id
        WHERE l.entry_id = $1 ORDER BY l.line_no`,
      [existing.id],
    );
    const same =
      prevLines.length === lines.length &&
      prevLines.every((p, i) => p.code === lines[i]!.accountCode && D(p.debit).eq(lines[i]!.debit) && D(p.credit).eq(lines[i]!.credit));
    if (!same) {
      throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Registrazione già presente con contenuto diverso', {
        eventId: draft.eventId,
        postingKey: draft.postingKey,
      });
    }
    return { entryId: existing.id, created: false };
  }

  let lineNo = 1;
  for (const l of lines) {
    const acc = await maybeOne<{ id: string }>(tx, 'SELECT id FROM accounts WHERE company_id = $1 AND code = $2', [
      draft.companyId,
      l.accountCode,
    ]);
    if (!acc) throw new DomainError('VALIDATION_ERROR', `Conto ${l.accountCode} inesistente per l'azienda`);
    await tx.query(
      `INSERT INTO journal_lines(entry_id, company_id, account_id, line_no, debit, credit) VALUES ($1,$2,$3,$4,$5,$6)`,
      [inserted.id, draft.companyId, acc.id, lineNo++, l.debit, l.credit],
    );
  }
  return { entryId: inserted.id, created: true };
}

export interface CashPosition {
  ledger: string;
  reserved: string;
  available: string;
  /** Fido (decisione del 27/11/2026): limite, scoperto in uso e residuo spendibile. */
  overdraftLimit: string;
  overdraftUsed: string;
}

/** Cassa contabile, prenotata e disponibile (§17: non spendere cash già riservato). */
export async function cashPosition(q: Queryable, companyId: string): Promise<CashPosition> {
  const r = await one<{ ledger: string; reserved: string }>(
    q,
    `SELECT (SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') AS ledger,
            (SELECT coalesce(sum(amount),0)::numeric(18,2) FROM cash_reservations WHERE company_id = $1 AND state = 'active') AS reserved`,
    [companyId],
  );
  const ledger = D(r.ledger ?? 0);
  const reserved = D(r.reserved ?? 0);
  const limit = await overdraftLimit(q, companyId);
  return { ledger: ledger.toFixed(2), reserved: reserved.toFixed(2), available: ledger.minus(reserved).toFixed(2),
    overdraftLimit: limit.toFixed(2), overdraftUsed: (ledger.lt(0) ? ledger.neg() : D(0)).toFixed(2) };
}

export async function accountBalances(q: Queryable, companyId: string): Promise<AccountBalanceDto[]> {
  const rows = await many<{ code: string; name: string; type: AccountBalanceDto['type']; balance: string }>(
    q,
    'SELECT code, name, type, balance FROM accounts WHERE company_id = $1 ORDER BY code',
    [companyId],
  );
  return rows.map((r) => ({ ...r, balance: D(r.balance).toFixed(2) }));
}

export async function journal(q: Queryable, companyId: string, limit = 100): Promise<JournalEntryDto[]> {
  const entries = await many<{ id: string; event_id: string; posting_key: string; effective_at: Date; description: string }>(
    q,
    `SELECT id, event_id, posting_key, effective_at, description FROM journal_entries
      WHERE company_id = $1 ORDER BY effective_at DESC, created_at DESC LIMIT $2`,
    [companyId, limit],
  );
  if (entries.length === 0) return [];
  const lines = await many<{ entry_id: string; code: string; name: string; debit: string; credit: string }>(
    q,
    `SELECT l.entry_id, a.code, a.name, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.entry_id = ANY($1::uuid[]) ORDER BY l.entry_id, l.line_no`,
    [entries.map((e) => e.id)],
  );
  return entries.map((e) => ({
    id: e.id,
    eventId: e.event_id,
    postingKey: e.posting_key,
    effectiveAt: new Date(e.effective_at).toISOString(),
    description: e.description,
    lines: lines
      .filter((l) => l.entry_id === e.id)
      .map((l) => ({ accountCode: l.code, accountName: l.name, debit: D(l.debit).toFixed(2), credit: D(l.credit).toFixed(2) })),
  }));
}

export interface ReconciliationReport {
  ok: boolean;
  unbalancedEntries: number;
  projectionMismatches: Array<{ code: string; projected: string; computed: string }>;
  trialBalance: { debit: string; credit: string };
  /** Attivo netto = Passivo + Patrimonio + (Ricavi − Costi non ancora chiusi a patrimonio). */
  balanceSheetOk: boolean;
}

/** Riconciliazione: ledger immutabile vs saldi proiettati; bilancio di verifica; equazione patrimoniale. */
export async function reconcile(q: Queryable, companyId: string): Promise<ReconciliationReport> {
  const unbalanced = await one<{ n: string }>(
    q,
    `SELECT count(*)::text AS n FROM (
       SELECT e.id FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id
        WHERE e.company_id = $1 GROUP BY e.id
       HAVING count(l.id) < 2 OR coalesce(sum(l.debit),0) <> coalesce(sum(l.credit),0)) x`,
    [companyId],
  );
  const rows = await many<{ code: string; type: string; balance: string; d: string; c: string }>(
    q,
    `SELECT a.code, a.type, a.balance, coalesce(sum(l.debit),0) AS d, coalesce(sum(l.credit),0) AS c
       FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id
      WHERE a.company_id = $1 GROUP BY a.id ORDER BY a.code`,
    [companyId],
  );
  const mismatches: ReconciliationReport['projectionMismatches'] = [];
  let td = D(0);
  let tc = D(0);
  let assets = D(0);
  let claims = D(0);
  for (const r of rows) {
    const computed = ['asset', 'expense'].includes(r.type) ? D(r.d).minus(r.c) : D(r.c).minus(r.d);
    if (!computed.eq(r.balance)) mismatches.push({ code: r.code, projected: D(r.balance).toFixed(2), computed: computed.toFixed(2) });
    td = td.plus(r.d);
    tc = tc.plus(r.c);
    if (r.type === 'asset') assets = assets.plus(computed);
    else if (r.type === 'contra_asset') assets = assets.minus(computed);
    else if (r.type === 'liability' || r.type === 'equity' || r.type === 'revenue') claims = claims.plus(computed);
    else if (r.type === 'expense') claims = claims.minus(computed);
  }
  const ok = Number(unbalanced.n) === 0 && mismatches.length === 0 && td.eq(tc) && assets.eq(claims);
  return {
    ok,
    unbalancedEntries: Number(unbalanced.n),
    projectionMismatches: mismatches,
    trialBalance: { debit: td.toFixed(2), credit: tc.toFixed(2) },
    balanceSheetOk: assets.eq(claims),
  };
}
