/**
 * M11-S02 — Premium (Master §17, §5; Balance 3.5.22.14 `account.premium_activation`).
 *
 * Diritto Premium = abbonamento `premium` valido all'istante per un membro dell'azienda. Attivazione solo amministrativa
 * per test (`adminSetPremium`, nessuna rotta API, nessun pagamento né fornitore, registro di audit immutabile); l'utente
 * non può attivarlo né modificarne lo stato. Funzione Premium del Master: programmare azioni agricole future oltre
 * l'annata corrente entro `clock.premium_schedule_days` (trattamenti e potature; nessun bonus economico). Il passaggio
 * Base/Premium non altera le attività già autorizzate.
 */
import { DomainError } from '@olive/shared';
import { maybeOne, one, type Queryable, type Tx } from '../../db';

export async function premiumActive(q: Queryable, companyId: string, at: Date): Promise<{ active: boolean; validUntil: string | null }> {
  const r = await maybeOne<{ valid_until: Date | null }>(q, `SELECT s.valid_until FROM subscriptions s JOIN company_members m ON m.user_id = s.user_id
     WHERE m.company_id = $1 AND s.plan = 'premium' AND s.valid_from <= $2 AND (s.valid_until IS NULL OR s.valid_until > $2) ORDER BY s.valid_until DESC NULLS FIRST LIMIT 1`, [companyId, at]);
  return { active: !!r, validUntil: r?.valid_until?.toISOString() ?? null };
}
/**
 * Attivazione/revoca amministrativa per test. Solo da script su database isolato: richiede `actor` esplicito con prefisso
 * `admin:` e motivo; scrive l'audit immutabile. Nessun importo, nessun riferimento di pagamento.
 */
export async function adminSetPremium(tx: Tx, i: { actor: string; userId: string; validFrom: Date; validUntil: Date | null; reason: string; revoke?: boolean; at: Date }) {
  if (!i.actor.startsWith('admin:')) throw new DomainError('FORBIDDEN', 'Attivazione Premium riservata all’amministrazione');
  if (!i.reason.trim()) throw new DomainError('VALIDATION_ERROR', 'Motivo obbligatorio');
  const u = await maybeOne<{ id: string }>(tx, 'SELECT id FROM users WHERE id = $1', [i.userId]);
  if (!u) throw new DomainError('NOT_FOUND', 'Utente inesistente');
  if (i.revoke) {
    const fut = await maybeOne(tx, `SELECT 1 FROM subscriptions WHERE user_id = $1 AND plan = 'premium' AND valid_from >= $2 LIMIT 1`, [i.userId, i.at]);
    if (fut) throw new DomainError('VALIDATION_ERROR', 'Revoca non anteriore all’inizio di validità: indicare una revoca successiva');
    const r = await tx.query(`UPDATE subscriptions SET valid_until = $2 WHERE user_id = $1 AND plan = 'premium' AND (valid_until IS NULL OR valid_until > $2)`, [i.userId, i.at]);
    await tx.query(`INSERT INTO admin_audit_log(actor, action, target, payload) VALUES ($1,'premium_revoke_test',$2,$3)`, [i.actor, i.userId, JSON.stringify({ reason: i.reason, at: i.at.toISOString(), rows: r.rowCount })]);
    return { revoked: r.rowCount ?? 0 };
  }
  const s = await one<{ id: string }>(tx, `INSERT INTO subscriptions(user_id, plan, valid_from, valid_until, provider_ref) VALUES ($1,'premium',$2,$3,'admin_test') RETURNING id`, [i.userId, i.validFrom, i.validUntil]);
  await tx.query(`INSERT INTO admin_audit_log(actor, action, target, payload) VALUES ($1,'premium_activate_test',$2,$3)`, [i.actor, i.userId, JSON.stringify({ reason: i.reason, subscriptionId: s.id, validFrom: i.validFrom.toISOString(), validUntil: i.validUntil?.toISOString() ?? null, payment: null })]);
  return { subscriptionId: s.id };
}
