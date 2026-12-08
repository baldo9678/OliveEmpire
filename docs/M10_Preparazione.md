# M10 — Preparazione (Consorzi)

Data: 2026-12-08 · Base: Master/Balance 3.5.22.11 · Roadmap: `docs/Development_Roadmap.md` (M10, dipendenze M01, M05–M09), `docs/Migration_Roadmap.md` (MIG-041, bloccato in parte da P0-24). Documento di preparazione redatto prima dell'avvio. **Aggiornamento 2026-12-08:** M10-S01 autorizzata e implementata; esito, interpretazioni e proposte (incluso P0-24) in `docs/M10_S01_Decisioni_e_Proposte.md`. Le otto decisioni del §5 restano da approvare.

## 1. Parametri bloccanti

| Parametro | Stato | Effetto su M10 |
|---|---|---|
| P0-24 `consortium.contract_deadline_rules` | pending | Senza scadenze per prodotto/stagione le commesse consortili non si possono generare (Master §12: «Deadline coerenti con produzione e deperibilità, da specificare nel contratto; nessun impegno se non verificabile»). Anche la **successione straordinaria** del consiglio è da specificare prima del pubblico. |
| P0-12 `market.npc_offer_seed_required` | pending | La generazione per valore usa il «prezzo corrente NPC» del prodotto: senza offerta NPC calibrata il valore base della commessa non è determinabile. |
| `logistics.distance_matrix_km` | pending | Consegna integrale e accettazione: costi e tempi di trasporto interdistrettuali non definiti (oggi solo trasporto nello stesso distretto). |
| P0-25 `progression.p2p_anti_wash` | pending | Non blocca M10; i conferimenti consortili non sono P2P. |

Parametri presenti nel Balance (`consortium.*`): membri minimi 3, costo di creazione 25.000 €, quote d'ingresso/annuali massime 10.000/5.000 €, consiglio 3, membri massimi per livello [5…12], soglie XP [0 … 1.000.000], XP 0,01/€ donato e 0,02/€ di commessa realizzata, quota del fondo 5%, cooldown 168 h, leghe Bronze/Silver/Gold/Platinum ai livelli 1/4/7/10, fasce di valore per lega, sconto minimo 0,5% e massimo 50%, riserva segreta 2–8%, durate d'asta (commesse 12 h, specialisti 72 h, licenze 48 h) e dei servizi (72/48 h), cadenza 12 h, coefficienti d'offerta, mix fresco/sfuso/confezionato per lega, penale aggiuntiva 15%, moltiplicatori di bonus [1, 0,75, 0,5, 0,25], slot per livello, basi di licenze e specialisti, prezzi di partenza per lega, anti-snipe 2–20 minuti.

## 2. Meccaniche consortili normative (Master §12)

- **Adesione:** una sola adesione per azienda, anche con sedi secondarie. Consorzio specializzato in una cultivar e in un distretto, con membri operativi compatibili. Membri minimi, costo di creazione e quote entro i limiti del registro. Uscita solo a obblighi risolti e dopo il cooldown. I bonus spettano ai membri presenti all'aggiudicazione, senza vantaggi da ingressi e uscite istantanei.
- **Fondo:** separato; donazioni irreversibili e senza prelievo; nessun debito né acquisto collettivo; non può diventare negativo.
- **Governo:** consiglio di dimensione configurata; solo i consiglieri partecipano alle aste; nessuna votazione ordinaria. Log trasparente di offerte, fondi e conferimenti.
- **Livello e leghe:**
  - livello da XP cumulativi (donazioni e commesse effettivamente realizzate), nessun tetto alle donazioni, nessuna retrocessione volontaria;
  - limite membri, lega e slot dal registro;
  - competizione globale per cultivar e lega.
- **Generazione delle commesse:**
  - valore obiettivo dalla fascia della lega; prodotto, cultivar, qualità e metodo compatibili al prezzo corrente NPC;
  - quantità = ⌊valore obiettivo / valore dell'unità logistica⌋; mai la stessa quantità a prezzi diversi;
  - fuori campagna niente fresco; CA solo confezionato; nessun blend consortile;
  - fattibilità da capacità e scorte senza creare merce; cadenza configurata con carry frazionario; un consorzio attivo richiede il minimo di membri economici reali.
- **Asta della commessa:**
  - sconto crescente con passo minimo e massimo e riserva NPC segreta; nei pareggi vince la prima offerta; offerta non revocabile; anti-snipe;
  - garanzia `Vbase × (sconto + failure_extra_penalty)`, integralmente disponibile nel fondo libero, vincolata all'offerta e senza sovrapposizioni.
- **Esecuzione:**
  - conferimenti volontari, vincolanti quando assegnati; la merce resta nel sito del socio e riservata;
  - **consegna tutto o niente**, con partenza automatica e garanzia liberata a esecuzione riuscita;
  - ricavo `Vbase × (1 − sconto)`: quota `treasury_share` al fondo, il resto pro rata ai soci per valore conferito;
  - XP consortili sul ricavo netto; XP aziendale solo sul VA effettivo.
- **Fallimento:** nessuna partenza; tutte le riserve liberate; zero ricavi e zero XP; perdita integrale della garanzia; nessuna penale individuale; storico di affidabilità per socio.
- **Licenze e specialisti:**
  - aste distinte per durata; il fondo paga, senza stipendi ricorrenti; slot per tipo senza duplicati;
  - bonus = base × moltiplicatore di lega;
  - licenze: aumentano il prezzo NPC dei prodotti compatibili, senza creare domanda, senza cambiare gli ordini accettati; escluse P2P, consorzio e retail a prezzo libero; CA specifico e generico non cumulabili;
  - specialisti: solo sulla componente eleggibile, senza doppio conteggio con R&D e management;
  - scadenza effettiva non prorogata dal cambio di livello.

## 3. Calibrazioni storiche (v3.5.21 §11, evidenza non normativa)

- Commesse pubbliche globali accessibili solo ai consorzi; GDO e private label restano canali privati; aderire è facoltativo.
- Conferimenti dopo la vittoria in unità di carico complete per referenza.
- Stati separati del conferimento: dichiarato, riservato, in viaggio, accettato, pagato. La barra di avanzamento principale segue l'accettato.
- Esempio storico: 200 pallet Nocellara 500 g = 96.000 kg. Va però rispettata la regola 3.5.22 del tutto o niente: lo storico parlava di liquidazione parziale «per contributo accettato», qui superata.
- «Conservare consorzi distrettuali, max 20 membri, regole cultivar/sedi, costi, specialisti, fondatore + CDA + forum della v3.5.5 salvo nuova approvazione»; la 3.5.22 fissa i membri massimi per livello [5…12] e il consiglio a 3 senza votazioni ordinarie.
- Codice legacy: nessun servizio consortile nel repository (verifica per nome dei file); M10 è nuovo integrale (MIG-041).

## 4. Schermate

| Tranche | OE | Contenuto |
|---|---|---|
| M10-S01 | OE-009 Consorzio | Adesione, membri, consiglio, livello e lega, fondo, log |
| M10-S01 | OE-034 Aste consortili | Commesse, sconto, garanzia, anti-snipe |
| M10-S01 | OE-035 Conferimento commesse consortili | Assegnazioni, riserve, avanzamento, stati |
| M10-S02 | OE-036 Licenze e specialisti | Aste, slot, durate, bonus |
| M10-S02 | OE-093 Fondo consortile e donazione | Donazione irreversibile, XP |
| M10-S02 | OE-094 Commessa consortile fallita | Rilascio delle riserve, perdita della garanzia |
| M10-S03 | OE-100 Mobile — commessa consortile e garanzia | Vista mobile |

Mockup PNG assenti nel repository: audit visivo `non_auditata`.

## 5. Decisioni da approvare prima di M10

1. **Scadenze delle commesse** (P0-24): tempo di consegna per tipo di prodotto (fresco, sfuso, confezionato) e stagione, coerente con deperibilità e produzione.
2. **Successione straordinaria** del consiglio (uscita, inattività o vacanza di un consigliere) e mandati per le decisioni straordinarie.
3. **Valore base senza offerta NPC calibrata** (P0-12): rinviare la generazione delle commesse o approvare un riferimento di prezzo.
4. **Logistica della consegna integrale** fra siti di soci in distretti diversi, senza matrice delle distanze: limitare al distretto del consorzio o approvare la matrice.
5. **Criterio di fattibilità** della generazione: quali scorte e capacità contano, come si escludono gli obblighi già presi, se la fattibilità è per consorzio o globale.
6. **Ripartizione del ricavo** fra soci quando il valore conferito differisce dal valore base (qualità superiore, arrotondamenti delle unità logistiche).
7. **Licenze e specialisti:**
   - componente eleggibile per ciascun bonus;
   - interazione con i benefici R&D e manageriali per evitare doppi conteggi (DEC-175/176 lasciano non classificate le basi COO/CMO/CHRO);
   - perimetro di sito e cultivar.
8. **XP consortile e XP aziendale:** conferma che la consegna consortile genera XP aziendale sul solo VA effettivo, con la stessa definizione di DEC-177.
