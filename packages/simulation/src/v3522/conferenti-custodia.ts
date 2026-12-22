/**
 * Logica di sola simulazione per merci del conferente già crivellate.
 * Non scrive inventario né contabilità: il chiamante deve eseguire le operazioni
 * in un'unica transazione, bloccare la riga e gestire l'idempotenza della richiesta.
 * La merce non acquistata resta di proprietà del conferente.
 */
export const FRAZIONI_CONFERENTE = ['table_large', 'table_medium', 'table_small', 'oil', 'reject'] as const;
export type FrazioneConferente = typeof FRAZIONI_CONFERENTE[number];
export type QuantitaFrazioni = Record<FrazioneConferente, number>; // grammi interi
export type PrezziFrazioni = Record<Exclude<FrazioneConferente, 'reject'>, number>; // micro-euro per kg
export type StatoCustodia = {
  id: string;
  revisione: number;
  scadenzaMs: number;
  stato: 'in_attesa' | 'concluso';
  disponibilitaGrammi: QuantitaFrazioni;
  prezziMicroEurKg: PrezziFrazioni;
};
export type PreventivoFrazioni = {
  custodiaId: string;
  revisione: number;
  quantitaGrammi: QuantitaFrazioni;
  totaleCentesimi: number;
};

function interoNonNegativo(n: number, campo: string): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${campo}: intero non negativo richiesto`);
}
function validaStato(s: StatoCustodia): void {
  if (!s.id || !Number.isSafeInteger(s.revisione) || s.revisione < 0 || !Number.isSafeInteger(s.scadenzaMs)) throw new Error('Custodia non valida');
  if (s.stato !== 'in_attesa' && s.stato !== 'concluso') throw new Error('Stato custodia non valido');
  for (const f of FRAZIONI_CONFERENTE) interoNonNegativo(s.disponibilitaGrammi[f], `Disponibilità ${f}`);
  for (const f of FRAZIONI_CONFERENTE) if (f !== 'reject') interoNonNegativo(s.prezziMicroEurKg[f], `Prezzo ${f}`);
}
/** Il prezzo totale viene arrotondato una sola volta al centesimo. */
export function preventivoConferente(s: StatoCustodia, quantitaGrammi: QuantitaFrazioni, oraMs: number): PreventivoFrazioni {
  validaStato(s);
  if (!Number.isSafeInteger(oraMs)) throw new Error('Data non valida');
  if (s.stato !== 'in_attesa' || oraMs >= s.scadenzaMs) throw new Error('Offerta non disponibile');
  let microEurGrammiPerKg = 0n;
  let totaleGrammi = 0n;
  const copia = {} as QuantitaFrazioni;
  for (const f of FRAZIONI_CONFERENTE) {
    const grammi = quantitaGrammi[f];
    interoNonNegativo(grammi, `Quantità ${f}`);
    if (grammi > s.disponibilitaGrammi[f]) throw new Error(`Quantità ${f} superiore alla disponibilità`);
    if (f === 'reject' && grammi !== 0) throw new Error('Gli scarti non sono acquistabili');
    copia[f] = grammi;
    totaleGrammi += BigInt(grammi);
    if (f !== 'reject') microEurGrammiPerKg += BigInt(grammi) * BigInt(s.prezziMicroEurKg[f]);
  }
  if (totaleGrammi === 0n) throw new Error('Seleziona almeno una frazione');
  const cents = (microEurGrammiPerKg + 5_000_000n) / 10_000_000n;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Totale oltre il limite consentito');
  return { custodiaId: s.id, revisione: s.revisione, quantitaGrammi: copia, totaleCentesimi: Number(cents) };
}
/** Ricalcola il preventivo a conferma: il chiamante deve bloccare la custodia nel DB. */
export function confermaConferente(s: StatoCustodia, p: PreventivoFrazioni, oraMs: number): { stato: StatoCustodia; acquistate: QuantitaFrazioni } {
  if (p.custodiaId !== s.id || p.revisione !== s.revisione) throw new Error('Offerta cambiata: aggiorna il preventivo');
  const corrente = preventivoConferente(s, p.quantitaGrammi, oraMs);
  if (p.totaleCentesimi !== corrente.totaleCentesimi) throw new Error('Prezzo cambiato: aggiorna il preventivo');
  const restanti = {} as QuantitaFrazioni;
  for (const f of FRAZIONI_CONFERENTE) restanti[f] = s.disponibilitaGrammi[f] - corrente.quantitaGrammi[f];
  return { stato: { ...s, revisione: s.revisione + 1, disponibilitaGrammi: restanti }, acquistate: corrente.quantitaGrammi };
}
