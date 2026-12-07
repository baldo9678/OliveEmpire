# M08-S03 — Simulazioni dei profili (Balance 3.5.22.10)

Input sintetici dichiarati in `scripts/m08/s03-profiles.ts`; funzioni pure del dominio; coefficienti del registro invariati.

| Profilo | PN | Patrimonio prudenziale | Rating iniziale → finale (punteggio) | P | S | E | DSCR storico | DSCR prospettico | Credito fornitori disp. | Cap bancario | Fido (limite, non concedibile) | Richiesto | Approvato | Garanzia finanziabile | Rata | Liquidità residua | Motivi di rifiuto |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1. Startup senza storico | 250.000,00 | 250.000,00 | BBB → BBB (65, startup) | 100.00 | 100.00 | 100.00 | — | — | 50.000,00 | 250.000,00 | 50.000,00 | 120.000,00 | 0,00 | 138010.00 | 14428.96 | 250.000,00 | DSCR prospettico ≥ 1.35: DSCR non dimostrabile: nessuna annata chiusa con flussi documentati (procedura startup da approvare) |
| 2. Agricola patrimonializzata | 670.000,00 | 670.000,00 | BBB → A (100, one_class_limit) | 100.00 | 100.00 | 100.00 | — | 10.85 | 104.000,00 | 737.000,00 | 155.000,00 | 110.000,00 | 110.000,00 | 160000.00 | 9214.32 | 30.000,00 | — |
| 3. Industriale con leva | 340.000,00 | 340.000,00 | BBB → A (80.43, computed) | 100.00 | 64.59 | 71.30 | 1.43 | 1.16 | 28.000,00 | 374.000,00 | 0,00 | 100.000,00 | 0,00 | 120000.00 | 16354.45 | 100.000,00 | Margine del cap bancario: cap 374000.00 € = max(0, patrimonio prudenziale 340000.00) × 1.1 (rating A); impegnato 520000.00 €; DSCR prospettico ≥ 1.3: DSCR prospettico 1.16 sotto il minimo 1.3 della classe |
| 4. Commerciale con crediti verso clienti | 290.000,00 | 275.000,00 | BBB → A (99.71, one_class_limit) | 99.29 | 100.00 | 100.00 | — | 8.62 | 5000,00 | 302.500,00 | 137.500,00 | 90.000,00 | 90.000,00 | 96000.00 | 7538.99 | 30.000,00 | — |
| 5. Redditizia ma illiquida | 500.000,00 | 500.000,00 | A → AA (99.13, one_class_limit) | 100.00 | 97.50 | 100.00 | 2.83 | 2.64 | 80.000,00 | 650.000,00 | 205.000,00 | 10.000,00 | 0,00 | 14400.00 | 2183.55 | 5000,00 | Quota propria dalla liquidità disponibile (mai dal fido): quota propria 8000.00 €, disponibile 5000.00 € |
| 6. In perdita | 250.000,00 | 250.000,00 | BBB → BBB (65, computed) | 100.00 | 0.00 | 100.00 | -0.60 | -0.48 | 40.000,00 | 250.000,00 | 0,00 | 28.000,00 | 0,00 | 28000.00 | 6289.56 | 80.000,00 | DSCR prospettico ≥ 1.35: Flusso di cassa operativo medio nullo o negativo |
| 7. Insolvente | 60.000,00 | 60.000,00 | BB → CCC (34.42, severe_insolvency) | 60.00 | 0.00 | 41.67 | 0.08 | — | 0,00 | 0,00 | 0,00 | 20.000,00 | 0,00 | 24000.00 | — | 0,00 | Nessun tasso per la classe CCC: nessun nuovo credito; Insolvenza grave: nessun nuovo credito; Margine del cap bancario: cap 0.00 € = max(0, patrimonio prudenziale 60000.00) × 0 (rating CCC); impegnato 215000.00 €; Quota propria dalla liquidità disponibile (mai dal fido): quota propria 10000.00 €, disponibile 0.00 €; DSCR prospettico ≥ —: Classe di rating senza DSCR minimo: nessun nuovo credito |

## Rimborso anticipato con rata scaduta

```json
{
  "installmentEur": "12024.14",
  "overduePrincipalEur": "8524.14",
  "overdueInterestEur": "3500.00",
  "outstandingEur": "100000.00",
  "accruedInterestEur": "1750.00",
  "overdueEur": "3500.00",
  "feeEur": "0.00",
  "totalEur": "105250.00",
  "note": "Rata 1 scaduta e non pagata: la sua quota capitale resta nel capitale residuo (100.000) e non è sommata di nuovo; si aggiungono solo gli interessi scaduti e il pro rata dall’ultima scadenza."
}
```
