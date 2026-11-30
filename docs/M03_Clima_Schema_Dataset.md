# P0-01 — Schema del dataset climatico richiesto da `scripts/m03/import-climate.ts`

P0-01 resta **aperto**. In questa sessione non è stato eseguito alcun download.

## Formato
- CSV UTF-8, separatore virgola, una riga di intestazione, una riga per distretto e giorno. File unico (come `clima_storico_giornaliero.csv` prodotto da `importa_clima.py`).
- **Colonne obbligatorie**, in qualunque ordine ma con questi nomi esatti:

| Colonna | Tipo | Unità | Significato |
|---|---|---|---|
| `district_id` | testo | — | Identificativo del distretto (elenco sotto) |
| `date` | data `AAAA-MM-GG` (UTC) | giorno | Giorno della serie |
| `rain_mm` | numero | mm/giorno | Precipitazione totale giornaliera (`precipitation_sum`) |
| `tmax_c` | numero | °C | Temperatura massima a 2 m (`temperature_2m_max`) |
| `tmin_c` | numero | °C | Temperatura minima a 2 m (`temperature_2m_min`) |
| `et0_mm` | numero | mm/giorno | Evapotraspirazione di riferimento FAO-56 (`et0_fao_evapotranspiration`) |

## Periodo
`agriculture.climate.historical_period` = **1991-01-01 … 2020-12-31**: 10.958 giorni per distretto, **525.984 righe** in totale.

## Distretti (48, da `agriculture.climate_seed`, con le coordinate rappresentative del seed da verificare)
IT-NOCELLARA-01…04 · IT-CERIGNOLA-01…04 · IT-CORATINA-01…04 · IT-LECCINO-01…04 · ES-PICUAL-01…04 · ES-ARBEQUINA-01…04 · ES-HOJIBLANCA-01…04 · ES-MANZANILLA-01…04 · GR-KORONEIKI-01…04 · GR-TSOUNATI-01…04 · GR-KALAMON-01…04 · GR-CHALKIDIKI-01…04.

## Regole di validazione (`validateDailyClimate`, dalle regole di `importa_clima.py`)
1. Ogni `district_id` appartiene ai 48 distretti; nessun distretto mancante.
2. Ogni distretto ha tutte le date del periodo, una sola volta (nessun buco, nessun duplicato).
3. Tutti i valori sono numerici e finiti.
4. `rain_mm ≥ 0` ed `et0_mm ≥ 0`.
5. `tmax_c ≥ tmin_c`.

Qualunque errore rifiuta l'intero file: nessuna correzione e nessun riempimento automatico. Con `--import` il dataset viene aggregato in 48 sottointervalli per anno (4 per mese) e nei giorni di caldo critico (32 °C aprile–maggio, 35 °C giugno–settembre, come nel simulatore originale; MIG-DISC-16), poi salvato con hash SHA-256 e provenienza.

## Esempio di record valido
```
district_id,date,rain_mm,tmax_c,tmin_c,et0_mm
IT-NOCELLARA-01,1991-01-01,3.2,15.4,7.9,1.12
```
(valori illustrativi del formato, non dati osservati)

## Comandi
```
# solo validazione
npx tsx scripts/m03/import-climate.ts clima_storico_giornaliero.csv --source "ERA5-Land via Open-Meteo, 1991-2020"
# importazione su database locale (mai Neon senza OLIVE_DB_AUTHORIZED=1)
npx tsx scripts/m03/import-climate.ts clima_storico_giornaliero.csv --source "ERA5-Land via Open-Meteo, 1991-2020" \
  --database-url postgres://postgres@localhost:55432/olive_dev --import
```
Un mondo usa il dataset solo con `climate_mode = 'historical'`. P0-01 si chiude con una tua decisione e un rilascio del Balance che dichiari fonte e provenienza.

## Compatibilità con ERA5-Land (fonte indicata nel Balance)
- La Historical Weather API di Open-Meteo offre ERA5-Land a 0,1° (circa 9–11 km) dal 1950, quindi copre il periodo 1991–2020. Per analisi pluridecennali Open-Meteo raccomanda di usare solo ERA5 o ERA5-Land.
- Lo schema è indipendente dal modello: basta che le cinque variabili giornaliere abbiano le unità indicate.
- **Differenze rispetto allo script originale:** `importa_clima.py` chiede `models=era5` (0,25°). Per ERA5-Land va usato `models=era5_land` (MIG-DISC-16).
- **ET0:** ERA5-Land non contiene ET0 FAO-56 come variabile nativa. `et0_fao_evapotranspiration` è calcolata da Open-Meteo dalle variabili del modello: va dichiarata come grandezza derivata nella provenienza.
- **Distretti costieri:** ERA5-Land è solo su terraferma; per i distretti sulla costa le coordinate restituite dalla griglia vanno confrontate con quelle richieste (l'importatore originale salva entrambe nei metadati).
- **Da verificare con una singola richiesta di prova** prima del download completo: unità restituite (`daily_units`), disponibilità di `et0_fao_evapotranspiration` con `models=era5_land`, coordinate restituite. Da questo ambiente la rete verso open-meteo.com non è raggiungibile.
