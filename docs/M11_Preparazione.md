# M11 — Preparazione: account, Premium, vacanza e inattività

Documento di preparazione: **M11 non è avviato** e nulla di quanto segue è implementato o approvato, salvo dove indicato.

> Aggiornamento 2026-12-08: M11-S01 eseguita (Balance 3.5.22.13). Stato delle otto decisioni, proposte e rapporto di preparazione in `docs/M11_S01_Decisioni_e_Proposte.md` §4–6. Il testo seguente resta la preparazione originale.
Fonti: `docs/Development_Roadmap.md` M11; Master §17; Balance 3.5.22.12 `account`; UX OE-038, OE-095, OE-096; Functional Coverage FC-0113…0116, 0223…0225, 0348…0349.

## 1. Perimetro (roadmap)
- Dipendenze: M01–M10. Master §17.
- Perimetro:
  - profilo e abbonamento;
  - pianificazione avanzata integrata con OE-095;
  - guardie e congelamento per azienda della vacanza;
  - rientro con eliminazione degli alimentari;
  - eliminazione degli inattivi nel rispetto delle controparti.
- Criteri di uscita:
  - congelamento completo e isolato;
  - rientro senza duplicazioni;
  - diritti dei terzi invariati;
  - nessun vantaggio a pagamento (no P2W).
- Tranche M11-S01: OE-038 Profilo e modalità vacanza; OE-096 Rientro dalla modalità vacanza.

## 2. Regole normative (Master §17)

**Vacanza**
- Per Base e Premium, entro la durata massima e il budget su finestra annuale mobile.
- Congela l'azienda per intero: biologia, età, salute, riserve, crescita, lavori, irrigazione, produzione, usura, ammortamenti, rate, interessi, fornitori, imposte, salari, affitti, R&D, campagne, vendite, XP e liquidità.
- I debiti restano; timer e scadenze ammissibili slittano della durata effettiva.
- Il resto del server continua e non ci sono diritti retroattivi.

**Attivazione vietata con:**
- insolvenze già maturate;
- commesse o conferimenti vincolanti;
- offerte o aste vincolanti;
- merci in transito;
- altre obbligazioni esterne incompatibili.

All'attivazione: ritiro automatico delle inserzioni ordinarie e rilascio delle riserve non contrattuali.

**Rientro**
- Anticipato o automatico alla scadenza.
- Azzeramento di ogni scorta alimentare (fresco, WIP, silos, fusti, inox e IBC, confezionati, retail), con perdita al costo storico.
- Restano packaging, concimi, fitofarmaci e contenitori vuoti, senza duplicare i contenitori svuotati.
- Asset, salute, età e fertilità preservati; fenologia riallineata senza raccolti retroattivi.

**Inattività**
- Si misura dall'ultimo accesso valido, con soglia e avvisi da `account.inactive_*`; la vacanza non azzera il conteggio.
- Oltre la soglia l'azienda di gioco viene eliminata:
  - obbligazioni verso terzi chiuse o rilasciate secondo contratto;
  - inserzioni, merci, cassa e asset rimossi;
  - terreni restituiti agli NPC;
  - debiti chiusi nel ledger;
  - adesione al consorzio revocata (le donazioni restano al fondo);
  - nessuna distribuzione gratuita ad altri account;
  - audit tecnici conservati separatamente;
  - nessuna cancellazione di proprietà o crediti legittimi delle controparti.

**Premium**
- Solo pianificazione avanzata e strumenti di analisi.
- Niente bonus di produzione, prezzo, XP, capienza o cultivar.
- Prezzi e trial nel registro.
- I job avanzati rispettano disponibilità, conflitti, liquidità e finestre.

## 3. Parametri del Balance (`account`, 3.5.22.12)

| Chiave | Valore |
|---|---|
| `vacation_max_days` / `vacation_budget_rolling_days` / `vacation_budget_period_days` | 14 / 28 / 365 |
| `inactive_days` / `inactive_notice_days` | 90 / [30, 60, 83] |
| `premium_month_eur` / `premium_year_eur` / `premium_trial_days` | 4,99 / 39,99 / 7 |

Provvisori del registro:
- `account.vacation_budget_rolling_days`: «budget su anno reale mobile»;
- `account.counterparty_guard`: «vacanza bloccata quando obbligazioni aperte toccherebbero diritti di terzi».

Pending che toccano M11: nessuno direttamente. P0-09 tocca le «merci in transito», oggi inesistenti.

## 4. Base già presente nel codice
- `users.last_active_at`: ultima attività autenticata, introdotta in M10-S02 per la decadenza dei consiglieri (DEC-199). Può fare da «ultimo accesso valido» se la definizione viene confermata.
- Scheduler persistente con eventi per azienda; congelamento e slittamento non esistono.
- Obblighi verso terzi già tracciati:
  - commesse e conferimenti consortili;
  - offerte e aste (M06, M10);
  - ordini B2B;
  - crediti e debiti fornitori (P0-13);
  - finanziamenti, fido e imposte (M08).
- Scrittura di perdita su scorte deperite: conto 5800.
- Nessun sistema di pagamento: Premium non è acquistabile e non esistono abbonamenti.

## 5. Decisioni da approvare prima di M11
1. **Ultimo accesso valido:** confermare la richiesta autenticata (DEC-199) oppure richiedere un login esplicito.
2. **Meccanismo di congelamento:**
   - opzione A, consigliata: un evento di sospensione per azienda che rinvia i suoi eventi della durata effettiva al rientro;
   - opzione B: un orologio logico per azienda.

   Va chiarito come rinviare interessi e imposte senza toccare i diritti dei terzi.
3. **Consigliere in vacanza:**
   - se perde il seggio (e il seggio entra nella votazione straordinaria);
   - come si concilia con «la vacanza non azzera il conteggio» dell'inattività;
   - le 168 h di inattività del consigliere continuano a decorrere durante la vacanza?
4. **Budget su finestra mobile:** come si contano i giorni (frazioni di giorno, inizio e fine in UTC).
5. **Eliminazione per inattività**, dettaglio contabile:
   - chiusura dei debiti (verso chi va la perdita: banca, fornitori);
   - destino della cassa residua;
   - terreni acquistati e starter;
   - crediti verso clienti già maturati.
6. **Premium senza sistema di pagamento:** solo flag amministrativo o trial; nessun incasso reale.
7. **Avvisi a 30, 60 e 83 giorni:** canale (notifiche in app) ed eventuale email.
8. **Inserzioni e aste all'attivazione della vacanza:** ritiro automatico delle sole ordinarie; aste con offerte = obbligo che blocca l'attivazione.

## 6. Schermate
- OE-038 Profilo e modalità vacanza (guardie, budget residuo, durata, motivi di blocco).
- OE-096 Rientro dalla modalità vacanza (esito: alimentari eliminati e valore della perdita, asset preservati).
- OE-095 Pianificazione avanzata (Premium): solo integrazione, senza vantaggi economici.

## 7. Test minimi previsti
- **Vacanza:**
  - attivazione rifiutata per ciascun obbligo esterno;
  - budget mobile;
  - congelamento di ogni sistema elencato al §2;
  - altre aziende non toccate;
  - slittamento delle scadenze ammissibili;
  - rientro anticipato e automatico;
  - eliminazione degli alimentari al costo storico senza duplicare i contenitori;
  - fenologia riallineata.
- **Inattività:**
  - avvisi;
  - eliminazione idempotente;
  - controparti intatte;
  - consorzio aggiornato (seggio vacante, donazioni conservate);
  - terreni agli NPC.
- **Premium:** nessuna differenza economica fra Base e Premium a parità di decisioni.
- **Sempre:** concorrenza, recupero offline, quadratura e regressioni su un mondo nuovo.

## 8. Rischi
- Il congelamento tocca quasi tutti gli scheduler: alto rischio di regressioni. Serve un inventario completo dei tipi di evento per azienda.
- L'eliminazione degli inattivi è irreversibile. Va eseguita solo su database isolato nei test e mai senza approvazione esplicita.
