# Verifica delle tare definitive (P0-18)

Generato da `scripts/m05/verify-tares.ts` sul Balance 3.5.22.5 (hash 92f3d3d679ca…). Nessun valore del registro è stato modificato dalla verifica.

Esito complessivo: **superata** (33/33 controlli).

Regola: peso lordo = massa del contenuto (olio: litri × densità `oil.density_kg_L` = 0.916 kg/L; olive e patè: netto dichiarato in kg) + tara unitaria, più la tara del cartone e del pallet una volta per cartone e per pallet.

## Per formato

| Formato | Netto | Contenuto kg | Tara unità kg | Lordo unità kg | Tara su lordo | Unità/pallet | Cartoni/pallet | Lordo pallet completo kg | di cui tare kg |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| PK01 Olive 500 g | 0,50 kg | 0,500 | 0,25 | 0,750 | 33,3% | 960 | 80 | 769,0 | 289,0 |
| PK02 Olive 1 kg | 1 kg | 1,000 | 0,40 | 1,400 | 28,6% | 600 | 100 | 895,0 | 295,0 |
| PK03 Secchiello 10 kg | 10 kg | 10,000 | 0,50 | 10,500 | 4,8% | 60 | 0 | 655,0 | 55,0 |
| PK04 Fusto 150 kg | 150 kg | 150,000 | 8,00 | 158,000 | 5,1% | autonomo | — | — | — |
| PK05 Olio 500 ml | 0,50 L | 0,458 | 0,35 | 0,808 | 43,3% | 1200 | 100 | 1024,6 | 475,0 |
| PK06 Olio 1 L | 1 L | 0,916 | 0,50 | 1,416 | 35,3% | 600 | 100 | 904,6 | 355,0 |
| PK07 Latta 5 L | 5 L | 4,580 | 0,30 | 4,880 | 6,1% | 160 | 40 | 817,8 | 85,0 |
| PK08 IBC 1000 L | 1000 L | 916,000 | 60,00 | 976,000 | 6,1% | autonomo | — | — | — |
| PK09 Patè 180 g | 0,18 kg | 0,180 | 0,15 | 0,330 | 45,5% | 2880 | 240 | 1047,4 | 529,0 |
| PK10 Patè 1 kg | 1 kg | 1,000 | 0,40 | 1,400 | 28,6% | 600 | 100 | 895,0 | 295,0 |

Cartone: tara 0,30 kg; pallet: tara 25,00 kg.

## Equivalenze logistiche (solo informative: tariffe e tratte restano bloccate da P0-09)

- Fusti: 4 per pallet equivalente → 632,0 kg lordi.
- IBC: 1 per pallet equivalente → 976,0 kg lordi.

## Controlli

| Controllo | Esito | Dettaglio |
|---|---|---|
| PK01.tara_positiva | ok | tara 0.25 kg |
| PK01.tara_minore_contenuto | ok | tara 0.25 kg < contenuto 0.500 kg |
| PK01.unita_cartoni_pallet | ok | 12 × 80 = 960 unità per pallet |
| PK02.tara_positiva | ok | tara 0.4 kg |
| PK02.tara_minore_contenuto | ok | tara 0.4 kg < contenuto 1.000 kg |
| PK02.unita_cartoni_pallet | ok | 6 × 100 = 600 unità per pallet |
| PK03.tara_positiva | ok | tara 0.5 kg |
| PK03.tara_minore_contenuto | ok | tara 0.5 kg < contenuto 10.000 kg |
| PK04.tara_positiva | ok | tara 8 kg |
| PK04.tara_minore_contenuto | ok | tara 8 kg < contenuto 150.000 kg |
| PK05.tara_positiva | ok | tara 0.35 kg |
| PK05.tara_minore_contenuto | ok | tara 0.35 kg < contenuto 0.458 kg |
| PK05.densita | ok | 0.5 L × 0.916 kg/L = 0.458 kg |
| PK05.unita_cartoni_pallet | ok | 12 × 100 = 1200 unità per pallet |
| PK06.tara_positiva | ok | tara 0.5 kg |
| PK06.tara_minore_contenuto | ok | tara 0.5 kg < contenuto 0.916 kg |
| PK06.densita | ok | 1 L × 0.916 kg/L = 0.916 kg |
| PK06.unita_cartoni_pallet | ok | 6 × 100 = 600 unità per pallet |
| PK07.tara_positiva | ok | tara 0.3 kg |
| PK07.tara_minore_contenuto | ok | tara 0.3 kg < contenuto 4.580 kg |
| PK07.densita | ok | 5 L × 0.916 kg/L = 4.580 kg |
| PK07.unita_cartoni_pallet | ok | 4 × 40 = 160 unità per pallet |
| PK08.tara_positiva | ok | tara 60 kg |
| PK08.tara_minore_contenuto | ok | tara 60 kg < contenuto 916.000 kg |
| PK08.densita | ok | 1000 L × 0.916 kg/L = 916.000 kg |
| PK09.tara_positiva | ok | tara 0.15 kg |
| PK09.tara_minore_contenuto | ok | tara 0.15 kg < contenuto 0.180 kg |
| PK09.unita_cartoni_pallet | ok | 12 × 240 = 2880 unità per pallet |
| PK10.tara_positiva | ok | tara 0.4 kg |
| PK10.tara_minore_contenuto | ok | tara 0.4 kg < contenuto 1.000 kg |
| PK10.unita_cartoni_pallet | ok | 6 × 100 = 600 unità per pallet |
| carton.tara_positiva | ok | tara 0.3 kg |
| pallet.tara_positiva | ok | tara 25 kg |

## Elementi non definiti dal registro (dichiarati, non inventati)

- Salamoia o liquido di governo: nessuna massa nel registro (Master §7: sale, soda e acqua come costi astratti di processo); il netto delle olive e dei patè è il peso sgocciolato dei lotti e il lordo non include liquido di governo.
- Capacità volumetrica dei formati olive e patè e del fusto: nessun volume nel registro (il riferimento storico v3.5.21 cita un fusto da 220 L con 150 kg netti, non normativo).
- Limiti di carico per pallet o per mezzo: non definiti nel registro né nel Master; nessun limite applicato. La verifica dei mezzi resta legata alla logistica (P0-09).

Conseguenza: il confezionamento definitivo è sbloccato (le tare esistono e superano i controlli); il peso lordo mostrato non contiene liquido di governo e nessun limite di carico viene applicato finché non sarà definito. Proposta per il proprietario in `docs/M05_Decisioni_Progettuali.md` (MIG-DISC-23).
