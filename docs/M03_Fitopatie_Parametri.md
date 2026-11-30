# M03 — Fitopatie: parametri disponibili e mancanti (da decidere)

Data 2026-11-30. **Stato:** patologie **non attive**. I trattamenti FT01/FT02/FT03 registrano la protezione ma oggi **non hanno effetti sulla produzione**, e l'interfaccia lo dichiara (cartella, trattamenti, diagnostica OE-051). È una limitazione temporanea, non una meccanica completata (DEC-035).

## Fonti verificate
1. **Balance 3.5.22.2 / Master 3.5.22 §4** (normativi):
   - per ciascun evento, `annual_probability` e `loss_range`;
   - formula `P_interval = 1 − exp(−λ·region_risk·susceptibility·(1−prevention)·delta_fraction)` con `λ = −ln(1−P_base)`;
   - stati incubazione / rilevata / progressione / contenuta;
   - FT01/02/03 con `eur_kg`, `dose_kg_ha`, `protection_h`, `efficacy`.
2. **Master v3.5.21 §4.4 e §5:** stesse probabilità e perdite; catalogo «FT01 fungicida, FT02 mosca, FT03 BIO». Include anche siccità significativa (25%) e calore in fioritura (15%), che il 3.5.22 rimuove perché già incorporati nel bilancio idrico e nello stress termico.
3. **Prototipo `OE_agronomia_v3522/motore.py`:** solo un rischio composito diagnostico (35%, perdita `0,15·(1−0,65·min(1, n_fito/3))`). Il Master 3.5.22 lo dichiara non sommabile alle patologie vere.
4. **Motore legacy v3.5.5** (`packages/balance/src/v1.ts`, righe 528–600; evidenza storica, mai normativa):
   - `cropRisks` con finestre di rischio in giorni del vecchio calendario settimanale;
   - `diseaseTiming` (incubazione 12 h, progressione 24 h);
   - `regionRiskMultiplier` = 1 (salvo siccità);
   - `cultivarTraits.susceptibility` per cultivar (con valori neutri 1,00 «in attesa di parametrizzazione» per Leccino, Picual, Hojiblanca, Koroneiki, Tsounati, Chalkidiki);
   - `treatments` con bersagli ed efficacia di prodotti legacy diversi da FT01–FT03.

## Tabella per patologia
Legenda: **B** = presente nel Balance 3.5.22.2 (normativo) · **L** = candidato dal motore legacy (non normativo, serve approvazione) · **—** = assente in ogni fonte.

| Parametro | Mosca dell’olivo | Occhio di pavone | Lebbra | Rogna | Grandine | Gelata | Xylella |
|---|---|---|---|---|---|---|---|
| Probabilità di insorgenza (annua) | B 0,35 | B 0,20 | B 0,12 | B 0,10 | B 0,05 | B 0,04 | B 0,001 (solo zone abilitate) |
| Rischio regionale | L 1 per tutti i distretti | L 1 | L 1 | L 1 | L 1 | L 1 | — zone abilitate non definite |
| Suscettibilità varietale | L Nocellara 1,30 · Cerignola 1,40 · Manzanilla 1,20 · Kalamon 1,10 · Coratina 0,80 · Arbequina 0,90 · altre 1,00 «in attesa» | L Nocellara 1,10 · Manzanilla 1,10 · Coratina 1,10 · Arbequina 0,80 · altre 1,00 | L Cerignola 1,10 · Kalamon 1,10 · Coratina 0,80 · altre 1,00 | L Arbequina 1,10 · altre 1,00 | — (danno fisico) | — | — |
| Condizioni climatiche | — (nessuna regola su pioggia, umidità o temperature) | — | — | — | — | — | — |
| Finestra di rischio | L giorni 3–7 del vecchio calendario (≈ 72–168 h) | L giorni 0–4 (≈ 0–96 h) | L giorni 4–7 (≈ 96–168 h) | L giorni 0–3 (≈ 0–72 h) | L giorni 3–7 | L giorni 0–2 | — |
| Incubazione / progressione | L 12 h / 24 h (comuni a tutte) | L 12 / 24 | L 12 / 24 | L 12 / 24 | non applicabile | non applicabile | — («grave pluriennale») |
| Danni produttivi | B perdita 5–30% | B 3–15% | B 5–25% | B 2–10% | B 10–60% | B 5–40% | — (`loss_range` null: pluriennale, abbattimento) |
| Effetti sulla salute dell’albero | — (il Master prevede il termine `disease` nella formula della salute, senza mappatura evento → perdita sanitaria) | — | — | — | — | — | — |
| Prodotti fitosanitari compatibili | B FT02 «mosca» (nome); L fly_control | B FT01 «fungicida» (nome); L copper, systemic_fungicide | B FT01 (nome); L systemic_fungicide | L copper (rameico, BIO); FT03 BIO solo «rischio autorizzato BIO» | nessuno (danno fisico) | nessuno | nessuna cura (Master) |
| Efficacia preventiva | B FT02 0,75 per 18 h | B FT01 0,70 per 24 h; FT03 0,60 per 12 h | B FT01 0,70 per 24 h | B FT03 0,60 per 12 h | — | — | — |
| Efficacia curativa | — (nessuna fonte) | — | — | — | — | — | — |

## Cosa serve per attivarle (nessun valore inventato)
1. **Approvare o sostituire i candidati legacy:** rischio regionale, suscettibilità (con valori reali per le sei cultivar oggi neutre), incubazione e progressione, finestre convertite nelle ore dell'annata 3.5.22 o legate alle fasi.
2. **Associazione evento → FT:** i nomi del Balance lo suggeriscono (FT01 fungicida, FT02 mosca, FT03 BIO), ma non è scritta.
3. **Condizioni climatiche:** se e come pioggia e temperature modulano il rischio.
4. **Effetti sulla salute ed efficacia curativa:** oggi assenti in ogni fonte.
5. **Xylella:** zone abilitate e regole di vincolo e abbattimento.
