# M12-B02 — Correzione del mercato NPC, sbocchi industriali e collaudo economico

Data 2026-12-14 · branch `migration-v3.5.22` · base 6a9cfd8 (funzionale) e 9b1b14a (documentale) · Balance 3.5.22.14 invariato · Master invariato (revisione §9 non applicata, vedi §1.3).

## 0. Sintesi

- **Il ciclo economico funziona dall'interfaccia per tre dei cinque modelli d'impresa in tutte le fasi, e per tutti e cinque fino alla vendita all'ingrosso** (fresco, sfuso, semilavorati mensa). E2E in browser 21/21 sul ciclo completo: raccolta mensa → vendita per gruppo → acquisto con preventivo informativo → campagna → vendita del semilavorato.
- **Sfuso conforme al Master (DEC-242):** ancora `seed_bulk_Q90_eur_L`, pass-through, qualità una sola volta. La formula di M12-B01 è stata eliminata dal calcolo; resta solo una funzione di confronto documentale.
- **Le 90 t non molite:** causa verificata sul motivo di blocco del job. La molitura si è fermata per **liquidità insufficiente** (700 € richiesti, 266 € in cassa) dopo un acquisto 2,7 volte oltre la capacità della finestra; l'olio prodotto non si vendeva perché non EVO.
- **Collaudo economico, 5 modelli × 3 annate:** riconciliazione e stato patrimoniale in quadratura in tutte le 15 annate. **Squilibrio forte:** frantoio, stabilimento e integrata guadagnano 37–121 mila € per annata; gli agricoltori puri restano intorno al pareggio (−1 / +3 mila €). È un risultato dei parametri sperimentali (λ = 1, m = 1) e delle ancore del Balance, non da correggere senza una tua decisione (§8).
- **Due difetti del motore corretti**, emersi dal collaudo:
  1. le vasche dei silos restavano «mature» per sempre dopo lo svuotamento, quindi uno stabilimento faceva una sola campagna in tutta la partita;
  2. arrotondamenti sotto il centesimo facevano divergere lotti e conti di magazzino (materiali, raccolta, vendite NPC che esauriscono un lotto).
- **Prove:** suite 113 file, 948/948 (base 933); web 24/24; controlli di tipo; `m00:validate`; e2e: ciclo B02 21/21, playtest B01 22/22, pannello alpha 21/21.

## 1. Decisioni implementate e aperte

### 1.1 Implementate

| Decisione | Implementazione | Ambito |
|---|---|---|
| DEC-242 | `bulkOilPrice`: ancora `seed_bulk_Q90_eur_L` + k_in·Δfresco·ρ/ω + k_proc·ΔFR·ρ/ω, poi `oil.quality.price_nodes` normalizzati a Q90 | Mercato NPC alpha |
| DEC-243 | Solo segmenti del registro: fresco da olio → industria; fresco da mensa e semilavorati → standard_mensa; sfuso EVO → mono; **sfuso vergine → vergine** (segmento esistente). Nessun moltiplicatore nuovo | Alpha |
| DEC-244 (indirizzo) | L'NPC acquista semilavorati mensa maturi (non WIP, non confezionati) a P_ref = `seed_output_eur_kg` + k_in·Δinput/seed_yield, con domanda finita per distretto e annata | Alpha, parametri **sperimentali** (§8) |
| DEC-245 | Nessun canale NPC per i confezionati | — |
| DEC-246 B | Domanda dello sfuso = λ × potenziale NPC del distretto (f × (ha_totali − ha dei giocatori) × resa T) × ω/ρ. Non dipende dagli ettari del singolo giocatore. λ = 1 **sperimentale, non definitivo** | Alpha |
| DEC-247 | Nessun fattore di classe; vergine venduto per Q (tetto 79, nodi continui); **lampante non vendibile** (non alimentare), blend bloccati (C_ref) | Alpha |
| DEC-248 | Perdita registrata una sola volta, al costo storico, solo per merce non recuperabile: (a) olio lampante, scartabile dal magazzino su azione del giocatore (5800); (b) tranche di raccolta interamente non conforme (5800). Nessuna svalutazione automatica; il decadimento resta solo qualitativo | Motore (non alpha) |
| DEC-249 | Scarto di cernita registrato a magazzino a valore zero, con movimenti raccolta e scarto su un lotto «reject» già scartato; il costo resta sui kg conformi | Motore |
| Bacino condiviso (§9–§10) | Nessun effetto sul codice (il bacino non è usato dall'NPC). Correzione del Master **non applicata** (§1.3) | — |

### 1.2 Aperte

| ID | Cosa manca | Effetto |
|---|---|---|
| DEC-244-Q | Correttivo di qualità per i semilavorati mensa: non definito, quindi i semilavorati sono venduti a P_ref senza correttivo | Q del semilavorato ininfluente sul prezzo |
| DEC-244-D | Valore definitivo di λ_semi (oggi 1) | Domanda di semilavorati di fatto non vincolante (32,8 milioni di kg nel distretto) |
| DEC-246-λ | Calibrazione P0-12 di λ (oggi 1) | Domanda dello sfuso di fatto non vincolante (11–14 milioni di L) |
| DEC-247-NF | Sbocco industriale non alimentare del lampante e suo prezzo | Il lampante si può solo scartare |
| DEC-248-NRV | Riduzione del valore recuperabile (costo o NRV): **non implementata**, per evitare una formula automatica | Fresco deteriorato a costo storico finché non viene lavorato |
| MIG-DISC-27 | Componenti di C_ref: `quality_price_factor`, BOMref, process_ref, prep_ref | Bloccati GDO, retail, accettazione prezzi B2B e quindi i confezionati |
| MIG-DISC-28 | Fiere | Un canale di acquisizione bloccato |
| M07 acquisizione | Il percorso campagne → lead → cliente → ordine non è implementato (nessun inserimento in `com_b2b_orders`). Dipende da C_ref per l'accettazione del prezzo | §7 |
| P0-12 multiplayer | Mercato NPC solo nell'alpha | — |
| P0-09 | Distanze | Conferimento fuori distretto e consegne |

### 1.3 Revisione del Master §9 (non applicata)

Volevo correggere in §9 la frase «Il bacino commerciale privato è persistente e indipendente per azienda, non si sottrae pubblico agli altri giocatori» con il principio condiviso approvato (P0-15, §10). Volevo anche registrare una nota di revisione tracciata (testo precedente, data, nessun coefficiente cambiato).

Un controllo di sicurezza automatico ha bloccato la modifica del file `docs/Olive_Empire_Master_v3.5.22.md`, quindi non l'ho fatta. Testo proposto per §9: «Il bacino commerciale è unico per distretto e condiviso da tutte le aziende (§10, P0-15): clienti persistenti con fabbisogno annuo finito, nessuna duplicazione del pubblico fra aziende o canali.»

## 2. Formule di prezzo

| Prodotto | Prima (M12-B01) | Ora (M12-B02) |
|---|---|---|
| Sfuso EVO | (fresh_oil + baseline_FR) × ρ / ω, **senza qualità** | [seed_bulk_Q90 + k_in·(F_now − F_base)·ρ/ω + k_proc·(FR_now − FR_base)·ρ/ω] × f_Q(Q)/f_Q(90). F_now senza moltiplicatore del fresco; nell'alpha F_now = F_base, quindi il prezzo vale seed × f_Q |
| Sfuso vergine | bloccato | come EVO (Q ≤ 79), segmento `vergine` |
| Lampante | bloccato | bloccato: non alimentare |
| Fresco | Pbase × nodi del fresco (Q85) | invariato |
| Semilavorato mensa | assente | seed_output + k_in·(F_tab_now − seed_input)/seed_yield, nessun correttivo Q |
| Curva | ∫ lungo la domanda, guardie 0,45 / 2,5 | invariata |

## 3. Confronto sulle 12 cultivar (sfuso a Q90; costo = fresco base + molitura FR L1 0,14 €/kg)

| Cultivar | Fresco €/kg | ω | B01 €/L | Seed €/L | Scarto | Ricavo B01 €/kg olive | Ricavo seed €/kg olive | Costo €/kg | Margine B01 | Margine seed |
|---|---|---|---|---|---|---|---|---|---|---|
| Nocellara | 1,170 | 0,160 | 7,2421 | 9,6138 | −24,7% | 1,265 | 1,679 | 1,310 | −0,045 | +0,369 |
| Coratina | 0,795 | 0,220 | 3,7056 | 5,2077 | −28,8% | 0,890 | 1,251 | 0,935 | −0,045 | +0,316 |
| Leccino | 0,733 | 0,180 | 4,2136 | 5,9916 | −29,7% | 0,828 | 1,177 | 0,873 | −0,045 | +0,304 |
| Cerignola | 0,320 | 0,120 | 3,1678 | 5,3366 | −40,6% | 0,415 | 0,699 | 0,460 | −0,045 | +0,239 |
| Picual | 0,567 | 0,220 | 2,7563 | 4,1153 | −33,0% | 0,662 | 0,988 | 0,707 | −0,045 | +0,281 |
| Arbequina | 0,584 | 0,190 | 3,2735 | 4,8521 | −32,5% | 0,679 | 1,006 | 0,724 | −0,045 | +0,282 |
| Hojiblanca | 0,566 | 0,180 | 3,3638 | 5,0137 | −32,9% | 0,661 | 0,985 | 0,706 | −0,045 | +0,279 |
| Manzanilla | 0,430 | 0,170 | 2,8288 | 4,4626 | −36,6% | 0,525 | 0,828 | 0,570 | −0,045 | +0,258 |
| Koroneiki | 0,611 | 0,210 | 3,0795 | 4,5299 | −32,0% | 0,706 | 1,039 | 0,751 | −0,045 | +0,288 |
| Tsounati | 0,762 | 0,220 | 3,5682 | 5,0496 | −29,3% | 0,857 | 1,213 | 0,902 | −0,045 | +0,311 |
| Kalamon | 0,480 | 0,190 | 2,7721 | 4,2751 | −35,2% | 0,575 | 0,887 | 0,620 | −0,045 | +0,267 |
| Chalkidiki | 0,400 | 0,160 | 2,8339 | 4,5410 | −37,6% | 0,495 | 0,793 | 0,540 | −0,045 | +0,253 |

Con la formula B01 il margine di molitura era negativo e identico (−0,045) per tutte le cultivar, perché la formula riproduceva il costo; con l'ancora del Master è positivo per tutte (+0,24…+0,37 €/kg). Il moltiplicatore di qualità sposta il prezzo: Q95 = ×1,10, Q75 = ×0,75. Nei collaudi gli oli sono a Q 97–99, quindi a ×1,16–1,19.

## 4. Diagnosi verificata delle 90 t non molite

Metodo: ho rieseguito la simulazione B01 sul codice di 6a9cfd8, in una copia separata del repository e su un database di test isolato, leggendo lo stato effettivo di job, lotti, serbatoi, prenotazioni, macchine, eventi e cassa.

| Verifica | Esito |
|---|---|
| Motivo di blocco del job | **«Liquidità insufficiente per il costo di processo (700 €)»** sul job in testa alla coda; 17 job dietro in attesa (coda FIFO, un job per famiglia). Confermato |
| Liquidità | Cassa 266 € a fine simulazione; costo di molitura di un lotto da 5 t pari a 700 € |
| Portata del frantoio | 10 job completati (50 t). Acquisti 135 t: 2,7 volte quanto lavorabile nella finestra con FR L1 |
| Serbatoi | 4 inox, 40.000 L di capienza, 2.409 L occupati: **non limitanti** |
| Qualità e deterioramento | Fresco in coda a Q85 iniziale, decadimento 0,01 Q/h: **non limitante** (la molitura accetta qualsiasi Q) |
| Riserva dei costi operativi | La riserva di cassa del job è la causa del blocco (sopra) |
| Lavoratori | Il frantoio non richiede operai: **non pertinente** |
| Logistica | Acquisto NPC accodato subito nella sede: **non limitante** |
| Scheduler | Coda servita a ogni completamento o accodamento e con il riavvio manuale. **Nessun nuovo tentativo automatico all'arrivo di liquidità**: anche con nuova cassa il job resta bloccato finché il giocatore non riavvia la coda (P1 UX) |
| Olio invenduto | 2.409 L non vendibili (classe non EVO, `OIL_CLASS_NOT_PRICED`) e domanda NPC dello sfuso di soli 14.714 L calcolata sullo starter: la cassa non si ricostituiva |

Conclusione: il giocatore simulato era irrazionale (acquisti senza guardare capacità e cassa); il motore si è comportato secondo le regole. Correzioni:
- nuovo giocatore simulato razionale: acquista il minimo fra riserva NPC, capacità residua nella finestra meno la coda, spazio di stoccaggio e liquidità meno una riserva di 15.000 €; riavvia la coda dopo gli incassi;
- **preventivo d'acquisto informativo**, nell'API e nell'interfaccia: capacità, coda, attesa stimata contro finestra residua, costo di lavorazione, liquidità necessaria e disponibile, perdita di qualità in attesa e rischi.

## 5. Risultati per modello (3 annate, `docs/M12_B02_Simulazione_5_Modelli.json`)

Condizioni: starter ufficiale (250.000 € e 10 ha a testa), clima sintetico, mercato NPC alpha base, sedi L1 in affitto, nessun finanziamento.

| Modello | Annata | Cassa inizio → fine (€) | Acquistato / raccolto (kg) | Trasformato | Ricavi (€) | Risultato (€) |
|---|---|---|---|---|---|---|
| PO agricoltore olio (Coratina I) | 1 | 250.000 → 216.337 | — / 54.950 (3,80 g) | — | 29.982 (fresco) | −997 |
| | 2 | → 219.448 | — / 60.449 | — | 33.768 | +778 |
| | 3 | → 224.821 | — / 60.879 | — | 35.286 | +2.334 |
| PM agricoltore mensa (Nocellara T) | 1 | 250.000 → 221.205 | — / 60.541 (7,32 g) | — | 70.776 (fresco mensa) | +2.904 |
| | 2 | → 224.422 | — / 58.939 | — | 69.708 | +1.389 |
| | 3 | → 227.031 | — / 53.163 | — | 64.747 | +554 |
| FR frantoio indipendente | 1 | 109.062 → 131.853 | 392.000 / 0 | 392 t → 97.991 L (0,250 L/kg) | 485.852 (sfuso) | +86.996 |
| | 2 | → 229.277 | 383.500 / 0 | 96.315 L | 579.670 | +92.125 |
| | 3 | → 323.835 | 383.500 / 0 | 96.315 L | 578.753 | +92.161 |
| ST stabilimento mensa | 1 | 168.062 → 45.784 | 54.000 / 0 | campagna GR 54 t (in maturazione) | 0 | −14.586 |
| | 2 | → 96.756 | 54.000 / 0 | 54 t → 48.600 kg (0,90) | 185.670 (semilavorati) | +40.833 |
| | 3 | → 138.505 | 54.000 / 0 | 48.600 kg | 185.670 | +36.830 |
| IN integrata (Coratina I) | 1 | 109.062 → 108.006 | 234.500 / 54.950 | 288.681 kg → 72.696 L | 330.100 | +81.027 |
| | 2 | → 232.440 | 350.500 / 60.449 | 385.167 kg → 96.715 L | 590.882 | +121.230 |
| | 3 | → 331.033 | 376.500 / 60.879 | 409.562 kg → 102.574 L | 615.729 | +105.657 |

Per ogni annata il file JSON contiene anche investimenti, ricavi per conto, costo del venduto, costi diretti, canoni, costi amministrativi, ammortamenti, perdite su scorte, uscite di cassa per natura (agricole, lavorazioni, canoni, acquisti NPC), capitale circolante, giacenze finali, ore macchina e utilizzo, e domanda e offerta NPC consumate e residue.

Letture:
- **L'industriale opera senza terreni propri** (FR: raccolto 0, 383–392 t molite per annata). Requisito verificato.
- **Utilizzo della capacità basso** (FR 13%, ST 2%): gli acquisti NPC sono consentiti solo nella finestra di raccolta (48 h per l'olio, 38 h per la mensa) e lo ST è limitato dai 54 t di un blocco silos L1.
- **Domanda NPC dello sfuso consumata < 1%** (80–103 mila L su 11,7–14,3 milioni di L), semilavorati 0,15% (48,6 t su 32,8 milioni di kg). Con λ = 1 la domanda è finita ma non vincola il singolo giocatore.
- **Offerta NPC di olive** 782 t per azienda (k × capacità × 45 h), consumata al 30–50%.
- **Agricoltori:** il prezzo del fresco scende al 69–73% del Pbase perché la domanda del fresco resta m × potenziale dei giocatori e il giocatore ne vende l'87–80%.
- **Peso dei frutti:** PM 7,3–7,5 g con il programma colturale; PO Coratina 3,8–3,9 g.
- Scarti di cernita 0,5–1,4%; nessuna perdita su scorte.
- **IN:** 25–52 t del proprio fresco restano in campo a Q56 perché gli acquisti NPC riempiono prima gli inox. È un limite del giocatore simulato (priorità degli acquisti sul proprio raccolto), non del motore.
- **Coda:** nessun scenario bloccato fra quelli eseguiti. Restano non collaudabili i confezionati (§8), il lampante (solo scarto) e il blend.

## 6. Riconciliazione fisica e contabile

- In tutte le 15 annate del collaudo, e nei test A/B e NPC, la riconciliazione è senza scarti: inventario, cassa, crediti e debiti, quadratura dello stato patrimoniale.
- **Massa (DEC-249):** raccolto = lotti conformi + scarto registrato (movimenti `harvest` e `scrap`), scarto a valore 0. Verificato nel test A/B.
- **Allineamento al centesimo (correzione):** materiali consumati e vendite NPC registrano l'importo al centesimo pari alla riduzione dei lotti rispetto ai conti di magazzino (`inventoryOutflowCents`, con la cassa dell'azienda bloccata per serializzare); il valore della raccolta per classi assegna il resto all'ultima classe. Prima, scarti di 1 centesimo comparivano dopo lotti esauriti o consumi di materiali.
- **Vendita massiva:** quantità esatta sui lotti interi (nessun residuo che bloccava serbatoi o vasche), lotti distinti mantenuti, idempotenza per lotto.
- **Silos (correzione del motore):** una vasca matura svuotata torna vuota al riempimento successivo e appare vuota nella matrice dei silos; resta la regola di una campagna per vasca e per annata.

## 7. Test

| Prova | Esito | Evidenza |
|---|---|---|
| Suite completa | **113 file, 948/948** | `docs/test-evidence/m12-b02/full-suite.log` |
| Nuovi | `m12-b02` unit 6; integrazione `m12-b02-npc` 5, `m12-b02-playtest-ab` 3, `m12-b02-sim-5-modelli` 1 | — |
| Web e controlli di tipo | 24/24; OK | `web.log` |
| `m00:validate` | Balance 3.5.22.14 valido, hash c280913b… invariato | `m00-validate.log` |
| E2E ciclo B02 (desktop e mobile) | **21/21** | `e2e-cycle.log`, `docs/screenshots/m12/b02-*.png` |
| E2E playtest B01 (regressione) | 22/22 | `e2e-playtest-b01.log` |
| E2E pannello alpha (regressione) | 21/21 | `e2e-alpha.log` |

**Playtest A/B** (`docs/M12_B02_Playtest_AB.json`, Nocellara T, 10 ha, finestre mensa [96, 134] h e olio [120, 168] h):

| | Peso medio | Raccolto | Quota mensa | Olio | Scarto |
|---|---|---|---|---|---|
| A, senza interventi | **2,57 g** | 6.864 kg | 2% | 6.620 kg | 96 kg |
| B, CO01–CO04 + irrigazione | **7,32 g** | 60.541 kg | 89% | 5.367 kg | 848 kg |
| Partita del proprietario | 6,86 g | 31.796 kg | 0% | 31.350 kg | 446 kg (1,4%) |

Con 6,86 g e destinazione mensa la quota mensa sarebbe circa 85–90%. Lo scarto del proprietario, 1,4% esatto, è quello di una raccolta senza classi mensa. Conclusione: **la raccolta del proprietario è stata eseguita con destinazione olio**. Le finestre e la destinazione predefinita introdotte in M12-B01 risolvono il caso (e2e: destinazione Mensa predefinita nella finestra). La partita sulla VPS non è stata toccata.

## 8. Blocchi commerciali residui

**P0**
- Confezionati: C_ref (MIG-DISC-27) e percorso di acquisizione M07 (campagne → lead → cliente → ordini) non implementati; fiere (MIG-DISC-28). Nessun canale NPC sostitutivo (DEC-245).
- P0-12 multiplayer: mercato NPC solo nell'alpha.

**P1**
- **Squilibrio economico** tra industria e agricoltura (+37…121 mila € contro −1…+3 mila € per annata). Dipende dalle ancore seed, da λ = 1 (domanda non vincolante), dall'offerta NPC di 782 t per azienda e da m = 1 per il fresco. Va calibrato in P0-12 con approvazione; il Balance non va toccato.
- DEC-244-Q e DEC-244-D, DEC-246-λ: parametri sperimentali da approvare.
- Lampante: solo scarto (DEC-247-NF). Blend: C_ref.
- La coda industriale bloccata per liquidità non riparte da sola quando arriva la cassa: serve il riavvio manuale.
- Fresco deteriorato a costo storico (DEC-248-NRV aperto).
- P0-09 distanze.

**P2**
- Lotti residui sotto il centesimo di valore non vendibili («Quantità troppo piccola»).
- 27 mockup senza OE-ID.

## 9. Matrice funzionale

`docs/M12_B02_Matrice_Funzionale.csv` (418 righe, 10 stati), generata da `scripts/m12/functional-matrix.py`. Righe aggiornate con evidenza M12-B02:

| Righe | Aggiornamento |
|---|---|
| FC-0064 | Mercato NPC corretto |
| FC-0049 | Riempimento silos e riuso delle vasche |
| FC-0273 | Campagne in tre annate |
| FC-0060 | Qualità e classe nel prezzo |
| FC-0033/0034/0047/0132/0164/0259/0260 | Evidenza M12-B01 mantenuta |

Accessibili in gioco: 217 sì (+1), 114 parziali; frontend 250 sì (+1). Resta una derivazione meccanica, non una verifica riga per riga. La matrice M12-B01 resta invariata come storico.

## 10. Commit

Un commit locale sul branch `migration-v3.5.22`, rebasato su origin e pushato; l'hash è in `Implementation_Status.md`.

## 11. Aggiornamento della VPS senza perdita dei salvataggi

Da eseguire sulla VPS, non è stato fatto in questa sessione.

1. Backup: `pg_dump -Fc -d <db_alpha> -f ~/backup/olive_$(date +%F_%H%M).dump`.
2. `git fetch && git checkout migration-v3.5.22 && git pull --ff-only`, poi `pnpm install --frozen-lockfile`.
3. `pnpm db:migrate`: applica solo la **0062**, additiva. Aggiunge `table_semi` al vincolo delle tabelle `alpha_npc_*` e due colonne descrittive (`basis`, `detail`). Nessun dato esistente cambia.
4. `pnpm --filter @olive/web build`, pubblicazione della `dist` in Nginx, `sudo systemctl restart <servizio-backend>`; nel log deve comparire `[sandbox] mercato NPC sperimentale: k=1 f=0.1 m=1 (base)`.
5. Effetti sui salvataggi in corso:
   - le riserve e le domande NPC dell'annata già create restano quelle calcolate con la base precedente; dalla prossima annata (o per un prodotto non ancora toccato) si usano DEC-246 B e λ;
   - i prezzi dello sfuso cambiano subito (DEC-242);
   - le vasche mature già vuote tornano disponibili al prossimo riempimento.
6. Smoke test: Mercato → gruppo di lotti → Vendi → preventivo per lotto; Compra → preventivo con «Lavorazione».

Rollback: ripristino del dump e checkout di 9b1b14a. La 0062 si annulla ripristinando i vincoli e rimuovendo le due colonne; non ci sono dipendenze esterne.

## 12. Prossima milestone proposta: M12-B03

1. Calibrazione P0-12 con decisioni sullo squilibrio: λ, λ_semi, offerta k, m del fresco. Rieseguire il collaudo con gli scenari già configurabili (`domanda_bassa`/`alta`) e una griglia di λ; nessuna modifica al Balance senza approvazione.
2. Decisioni MIG-DISC-27 (C_ref) e DEC-244-Q, poi implementazione di M07 acquisizione (campagne → lead → ordini B2B dal bacino condiviso), per chiudere i confezionati.
3. Correzione del Master §9 (se riautorizzata) e approvazione di DEC-247-NF / DEC-248-NRV.
4. UX: ripartenza della coda all'arrivo di liquidità (o avviso), vista di tracciabilità lotto → tranche, scarto della polvere di lotto.
5. Nuovo playtest su VPS con i cinque modelli.
