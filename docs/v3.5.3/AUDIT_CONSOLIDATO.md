# v3.5.3 consolidato — audit del repository e roadmap

Data: 27/11/2026. Fonte prevalente: `Olive_Empire_v3.5.3_Aggiornamento_Consolidato.md` (sostituisce l'Addendum Audit Parte 1).
Base per le regole non modificate: v3.5.2 e manuale v1.2. Fixture: `olive_v353_cultivar.py`, `Olive_Empire_12cultivar_catalogo.csv`,
`Olive_Empire_12cultivar_TIR.csv` (copie in `docs/simulations/v3.5.3-consolidato/`).

## 1. Stato del repository prima del consolidato (commit `2d704d3`)

Catalogo 2.20.0 con configurazione `3.5.3-b1` (Addendum Parte 1). Implementato e verificato sul database:
fresco k 0,010/0,001 × metodo, coda di molitura, fido e tetto aggregato, interessi semplici, pagamenti alla partenza e GDO +72 h,
traguardi, mercato NPC solo tradizionale, compatibilità impianti. Motore puro già pronto (non integrato) per blend, rimanenze,
mutui strutturali, CRM/fiere/gare, manutenzione/usato.

## 2. Funzionalità esistenti da modificare (conflitti con il consolidato)

| Area | Oggi nel codice | Consolidato | Milestone |
|---|---|---|---|
| Catalogo cultivar | 8 attive (con Biancolilla, Lecciana), Chemlali legacy | 12 attive (4 per IT/ES/GR); Chemlali, Biancolilla, Lecciana legacy senza relabel | C1 |
| Dotazione iniziale | cultivar decisa dalla regione (Tunisia → Lecciana) | il giocatore sceglie la cultivar; sede in una regione dove è predominante (richiesta del titolare) | C1 |
| Regioni | 6, inclusa Tunisia; nessuna coordinata | servono Italia centrale, Catalogna, Creta, Macedonia greca; distanza deterministica e visibile | C1 (hub e distanze), C3 (tariffe) |
| Curva età tradizionale | nodi vivaio + −0,5 pt/anno oltre 80 | nodi lineari fino a 100 anni = 95% | C1 |
| Curva Lecciana S | eccezione 2/3/4 anni | eliminata con la Lecciana; S unica 2/3/5 → 20/55/100 | C1 |
| DOP | disciplinari a 6 regioni con Biancolilla/Lecciana | una zona DOP di gioco per cultivar (tabella §14.2) | C1 (zone), C6 (regole) |
| Stabilizzatore NPC | per 1.000 player (6,5 M L, 8.000 ha) | nessuna quota per 1.000; mercato strutturale 2,25 mld L e 900.000 t; NPC = deficit per segmento | C2 |
| Mercato e domanda | scala per N attivi (`MARKET_SCALE`, `referenceTonsPer1000`, 86 riferimenti) | domanda strutturale indipendente dai player, quote accessibili, P = P_base·(D/O)^0,65·M_Q | C2 |
| Agricoltori NPC | rete regionale condivisa con lock | reti personali persistenti, allocazione univoca dal pool macro | C2 |
| Terreni | catalogo infinito per regione | riserva fisica finita per regione, trasferimento di proprietà atomico | C2 |
| Logistica | classi locale/nazionale/europeo/Tunisia a €/kg, ore | trasporto a carico di chi compra, tariffe agricole €/kg e commerciali €/pallet per distanza, scheduler al minuto | C3 |
| Prezzo olio | origine (tunisina…nocellara) | composizione per cultivar × curva Q × mercato | C4 |
| Sedi | una sede, stabilimenti per regione | più sedi in più paesi, magazzini per sede, ledger consolidato | C4 |
| Certificazioni | BIO/DOP a forfait | BIO a conversione per appezzamento, DOP reputazionale | C6 |
| Consorzi, eventi, Premium | assenti | §12, §17, §18 | C5–C8 |

Nessuna IGP nel codice; nessun limite di sedi o linee da rimuovere oltre a quanto sopra.

## 3. Roadmap

| Milestone | Contenuto | Test |
|---|---|---|
| **C1** ✔ | Catalogo 12 cultivar (fixture CSV), legacy, quote log, regioni nuove con hub e distanze, partenza per cultivar, curve età, zone DOP di gioco, TIR riproducibile 20 combinazioni, registro asset | A24, A25, A26, A27, A34, A37, A69 + regressioni |
| **C2** ✔ | Mondo permanente: riserva territoriale, mercato strutturale per segmento, controller NPC e prezzi dietro feature flag, osservatorio, reti personali | A01, A02, A35, A36, A38, A39, A40 |
| **C3** ✔ | Logistica e trasporti §13 con scheduler indipendente dai tick: tipi di spedizione, tariffe agricole e a pallet, merce in viaggio, portale fornitori, autocarro proprio | A41–A46 |
| C4 | Blend e prezzo per composizione, rimanenze e vita commerciale, celle, manutenzione/usato/linee, più sedi | A08–A11, A28–A31, A55 |
| C5 | Mutui finalizzati, CRM, fiere, ordini e gare, marketing varietale, eventi amministratore | A03, A04, A14–A16, A21–A23, A56, A57 |
| C6 | BIO e DOP, scarti astratti | A47–A53 |
| C7 | Operazioni massive e dashboard, consorzi, tesoreria, specialisti, acquisti collettivi e aste | A54, A58–A65 |
| C8 | Premium e scadenza, simulazione integrata | A66–A68, A70 |

Già verificati sul database e confermati dal consolidato (testo invariato): A05, A06, A07, A12, A13, A17, A18, A19, A20, A32, A33.
