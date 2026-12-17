# Olive Empire — Design System v1.0

**Contratto UI per implementazione React/TypeScript · motore v3.5.22 · 30 novembre 2026**

Stato: proposta implementativa, non libreria già sviluppata. Nessuna modifica alle meccaniche. Figma non necessario. Questo documento specializza UX_Master.md §15; Navigation.json resta autorevole per percorsi e UX_Registry.json per associazioni schermata/componente. Master motore e Balance prevalgono su qualsiasi mockup. Le immagini sono riferimenti visivi, mai sfondi di interfacce operative. I 100 mockup definitivi non sono stati tutti acquisiti o auditati. Le misure, i font, i breakpoint e i token supplementari qui proposti sono decisioni UX da testare.

## 1. Identità e token

Aggiornamento Patch 10.1: palette effettiva centralizzata e token grafici supplementari.

Gestionale mediterraneo, professionale, caldo, leggibile. Logo serif oro/avorio con ramo d'ulivo, header verde scuro, sidebar verde imperiale, selezione verde, contenuto a card chiare. Foto realistiche per cultivar e ambienti; miniature isometriche per asset. Evitare glassmorphism, gradienti vistosi, emoji al posto di icone, bordi pesanti, decorazioni da gioco arcade. Riprendere la gerarchia del riferimento originale Mercato esaminato; NON copiarne cultivar, prezzi, qualità o tempi di trasporto dimostrativi.

Palette base già proposta nel Master UX, integrata da token semantici. La palette Playable UX Alpha usa #668347 come colore identitario; per testo piccolo bianco usare action #4b6533. Non affidare contrasto o stato al solo colore.

```css
:root {
  --oe-header: #233b2a;
  --oe-brand: #668347;
  --oe-action: #4b6533;
  --oe-action-hover: #3c5228;
  --oe-action-pressed: #304522;
  --oe-bg: #f4f1e7;
  --oe-surface: #fff;
  --oe-sidebar: #233b2a;
  --oe-subtle: #eeeee3;
  --oe-selected: #e8efdb;
  --oe-gold: #c5a365;
  --oe-text: #30372d;
  --oe-muted: #565f51;
  --oe-border: #d8dacd;
  --oe-control-border: #818675;
  --oe-focus: #365D9A;
  --oe-success: #365C2C;
  --oe-success-bg: #E7EFDC;
  --oe-warning: #79500B;
  --oe-warning-bg: #FFF0CE;
  --oe-warning-accent: #D5A34D;
  --oe-danger: #A13B35;
  --oe-danger-bg: #FBE8E5;
  --oe-danger-accent: #B54A42;
  --oe-info: #345B79;
  --oe-info-bg: #E4EDF4;
  --oe-neutral: #555B52;
  --oe-neutral-bg: #E9E9E2;
  --oe-on-action: #FFFFFF;
  --oe-on-header: #FFFDF8;
  --oe-space-1: 4px;
  --oe-space-2: 8px;
  --oe-space-3: 12px;
  --oe-space-4: 16px;
  --oe-space-6: 24px;
  --oe-space-8: 32px;
  --oe-radius-control: 8px;
  --oe-radius-card: 14px;
  --oe-radius-dialog: 16px;
  --oe-shadow-dialog: 0 16px 48px rgb(35 59 42 / 24%);
  --oe-font-ui: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --oe-font-logo: Georgia, "Times New Roman", serif;
  --oe-header-h: 72px;
  --oe-sidebar-w: 248px;
  --oe-detail-w: 380px;
  --oe-shadow-card: 0 2px 8px rgb(35 59 42 / 7%);
  --oe-hero-glow-original: #587044;
  --oe-hero-dark: #263b2c;
  --oe-hero-text: #f8f6ec;
  --oe-hero-muted: #d5dfbf;
  --oe-hero-divider: #ffffff40;
  --oe-destination-hover: #f0f3e7;
  --oe-phenology-dark: #293f2d;
  --oe-phenology-progress: #cbd7a2;
  --oe-phenology-current: #729148;
  --oe-asset-surface: #e8ebd9;
  --oe-format-selected: #78934f;
  --oe-progress-accent: #65843a;
  --oe-finance-track: #a0a0a033;
  --oe-finance-negative: #b65749;
  --oe-header-divider: #ffffff24;
  --oe-sidebar-overlay: #ffffff18;
  --oe-sidebar-gradient: #2c492f;
  --oe-sidebar-active: #4d673d;
  --oe-sidebar-muted: #c6d3bc;
  --oe-sidebar-divider: #ffffff30;
  --oe-sidebar-focus: #e4c482;
  --oe-asset-gradient-light: #f3f4ea;
  --oe-asset-gradient-dark: #e2e8d4;
  --oe-button-shadow: #233b2a20;
  --oe-hero-glow: #4c6840;
  --oe-card-hover-shadow: #233b2a1a;
}
```

Inter è una proposta, non font identificato nei mockup; usare fallback di sistema se non disponibile. Logo originale da asset approvato, non ricostruire varianti per pagina. Icone outline/filled coerenti della stessa libreria (proposta Lucide), 16/20/24 px. Icona decorativa aria-hidden, pulsante solo icona con nome accessibile e tooltip non indispensabile all'uso. Non consegnare screenshot di icone o testi come asset UI.

### Tipografia e densità

| Ruolo | Dimensione / interlinea | Peso |
|---|---|---|
| Titolo pagina | 28/36 px | 700 |
| Titolo sezione | 20/28 | 650–700 |
| Titolo card | 16/24 | 600 |
| Corpo, form, tabella | 14/21 | 400–500 |
| Metadati | 12/18 | 400–500 |
| KPI | 26/32 | 700 |

Numeri tabulari, allineati a destra in tabelle; unità esplicite; non comprimere testi essenziali sotto 12 px. Controlli desktop min 36 px (preferiti 40); mobile target 44×44 px. Focus visibile 2 px con offset 2; mai rimuoverlo. Card padding 16, gap 12–16, sezioni 24; usare scala token, non coordinate assolute da screenshot. Ombra minima nelle card; bordi leggeri.

## 2. Shell e layout responsive

Desktop ≥1280 px: header unico, sidebar 248 px, main fluido min-width:0, pannello dettaglio 320–400 px solo quando utile. Layout CSS grid/flex, non canvas per testo e comandi. Tablet 768–1279: sidebar comprimibile o drawer, dettaglio come drawer o vista piena se spazio insufficiente. Mobile <768: header compatto, menu MobileDrawer, contenuto una colonna, tab scrollabili con focus visibile, dettaglio a pagina/pannello pieno; azione primaria in footer sticky senza coprire contenuto, rispetto safe area. Breakpoint proposti, da validare a 360/390/768/1024/1280/1536/1920 px, zoom 200%. Non imporre 16:9 al runtime. Tabelle ampie possono avere scroll orizzontale confinato e intestazioni accessibili; azioni principali sempre raggiungibili. Non nascondere vincoli essenziali su mobile.

Header: logo → Dashboard, cassa disponibile, fido separato quando pertinente, annata/fase generale, orario/timer server, notifiche, profilo. Fase del terreno distinta dalla fase generale. Sidebar: Dashboard, Uliveti, Stabilimenti, Magazzino, Mercato, Commerciale, Finanza, Ricerca & Sviluppo, Consorzio; Azienda dal profilo. Non duplicare menu per ogni immagine. Stato attivo da Navigation.json. Auth e onboarding fuori shell. ScopeSelector sede/distretto/consolidato coerente con route; mantenere selezione e scroll al ritorno, non applicare filtro territoriale alla finanza consolidata. Breadcrumb descrittivo, link notifica e cross-link alla stessa destinazione canonica. Dialoghi non sono nuove pagine economiche. Varianti mobile usano medesimi comandi.

## 3. Contratto dei 26 componenti canonici

I nomi seguenti sono quelli di UX_Registry.json.shared_contract.components. Props indicate come concetti, non API già esistenti. Separare presentazione da adapter di dominio; componenti puri non eseguono mutazioni. Eventi emessi verso controller, autorizzazioni e preventivi dal server. Nuove primitive interne (Button, Icon, Input, ModalBase, ChartFrame) non sostituiscono gli identificativi canonici.

| Componente | Dati / comportamento | Stati e accessibilità |
|---|---|---|
| AppShell | slot header/sidebar/main/overlay; route e scope condivisi | skip link, landmark, sessione scaduta, responsive |
| Header | company, cassa, fido, annata, fase, server time, alert count, profilo | valori mancanti espliciti, menu tastiera |
| Sidebar | menu da Navigation.json, active route, unlock | aria-current, label anche in modalità compatta |
| ContextTabs | tab canonici del modulo, active id | focus, tablist se pannelli locali; link se route |
| Breadcrumb | antenati e oggetto corrente, ritorno | nav, aria-current, niente link fittizi |
| ScopeSelector | sede/distretto/consolidato, allowed scopes | selezione valida, vuoto, locked, nessun cambio economico |
| KPI | label, value, unit, period, scope, delta opzionale | zero distinto da null; trend con segno e testo |
| DataTable | righe con ID, colonne, sort/filter/page, selezione, azioni | header semantici, loading/empty/error, selezione locale se richiesta |
| FilterBar | filtri espliciti, reset, risultati | label, count, scope visibile, tastiera |
| AssetCard | codice, immagine, livello/tipo, stato, capacità, sede | selezione, placeholder se asset assente, nessuna azione implicita |
| LotDetail | SKU/lineage, quantità, riserve, unità, Q/classe, annata/scadenza, ubicazione, costo storico | campi applicabili al tipo; niente qualità inventata |
| CapacityMeter | total, occupied, reservedAdditional, unit, scope | segmenti non sovrapposti, testo assoluto e percentuale, saturazione/errore |
| ProgressTimer | start/end server, progress, state, timeKind | conto alla rovescia reale, refresh a zero, mai completamento locale |
| StatusLabel | UI state, label, semantic tone, reason | testo e icona oltre colore; mappare enum motore senza sostituirli |
| AlertList | eventId, severity, object, deadline, target, readState | deduplica, link canonico, letto non modifica gameplay |
| Money | decimal EUR, precisione, periodo/scope se necessario | Intl it-IT, segno, niente float per calcoli economici |
| Quantity | valore, unità, precisione e limiti server | kg/L/ha/m²/pallet/pezzi, nessuna conversione implicita |
| QuoteSummary | righe costi, qty, durata, riserve, esiti, warnings, balanceVersion, validità | quote_changed, unavailable, errori inline, nessun totale inventato |
| ConfirmDialog | titolo azione, oggetto, riepilogo, conseguenze, confirm/cancel | focus trap, ritorno focus, doppio invio bloccato, ESC prima del commit |
| FormField | label, value, unit, constraints, help, error | inputmode, associazione errori/label, parse locale, server revalidate |
| EmptyState | motivo e CTA compatibile | distinguere nessun dato, nessun risultato e funzione non sbloccata |
| LoadingState | skeleton stabile o indicatore, aria-busy | non simulare valori; niente layout shift critico |
| ErrorState | messaggio, recovery, retry se sicuro, traceId opzionale | no stack trace, non ritentare mutazione con nuova chiave |
| LockedAction | motivo, requisito, link risolutivo se ammesso | differenziare unlock, permessi, risorse, parametro assente |
| AuditTimeline | eventi reali, timestamp, attore/oggetto, quantità/stato | ordine e fuso espliciti, nessuna modifica storica |
| MobileDrawer | menu/dettaglio contestuale e trigger | focus trap se modale, ESC, ritorno focus, scroll bloccato solo sotto overlay |

### Primitive e gerarchia azioni

Button primary: una azione dominante per area operativa; secondary outline per alternativa, tertiary testuale per navigazione, destructive per azioni irreversibili; loading mantiene larghezza e blocca duplicati; disabled con motivo leggibile anche senza hover. Form: label sopra, valore/unità insieme, errore sotto, helper non sostituisce label. Numeri min/max/step derivano da server e Balance; non hardcodare quantità di gioco nei componenti. Checkbox per multiselezione, radio per modalità mutuamente esclusive, switch solo per policy effettivamente persistente. Dialog 480–640 px tipico, wizard complesso 760–960 px o pagina su mobile; una sola conferma finale quando prevista dal Master. Non aprire catene di dialoghi modali annidati; usare step o pannello interno. Toast per esiti non critici, inline/banner per blocchi e rischi, alert persistente per scadenze. Nessuna notifica solo a scomparsa per un'azione economica fallita.

## 4. Pattern operativi per dominio

| Modulo | Pattern riutilizzabile | Controllo decisivo |
|---|---|---|
| Dashboard | KPI + AlertList + ProgressTimer | attività autorizzate ≠ da autorizzare |
| Uliveti | DataTable raggruppata + AssetCard + FormField + QuoteSummary | distretto unico per cumulativo, kg/pianta, passaggi sequenziali, impianto irriguo proprio |
| Stabilimenti | ScopeSelector + AssetCard + CapacityMeter + AuditTimeline | area/slot, condizione distinta dalla vita, ore operative, silos neutri |
| Magazzino | DataTable + LotDetail + CapacityMeter | fisico/impegnato/libero senza doppio conteggio, niente fresco in deposito |
| Mercato | FilterBar + DataTable + QuoteSummary | NPC/P2P/aste distinti, offerta manuale, unità vendibili, riserva |
| Commerciale | DataTable + FormField + AuditTimeline | ordini accettati vincolanti, priorità, auto-dispatch, retail separato |
| Finanza | KPI + Money + DataTable + QuoteSummary | cassa/fido/debito distinti, rate per annata, solo credito previsto |
| Ricerca | AssetCard + ProgressTimer + LockedAction | livelli, slot, prerequisiti e pagamenti effettivi |
| Consorzio | DataTable + CapacityMeter + ConfirmDialog | garanzia intera, permessi, niente consegna parziale |
| Azienda/account | KPI + AuditTimeline + ConfirmDialog | progressione unica, vacanza e perdita scorte esplicite |

Grafici: serie da backend con unità, periodo, legenda e riepilogo testuale; forecast distinto da osservato (tratteggio e label). Nessun grafico con valori inventati per riempire spazio. Tabelle finanziarie con subtotali riconciliati. Layout isometrico PixiJS per rappresentazione dello spazio industriale, non editor obbligatorio di posizioni né simulatore client; alternativa testuale/tabellare delle capacità e azioni. Mappe con elenco distretti accessibile, dati dal registro. Non introdurre microgestione non prevista.

## 5. Stati condivisi e transizioni

I 12 stati del registro sono stati UI; non nuovi enum del motore.

| Stato | Presentazione / comportamento |
|---|---|
| loading | skeleton, aria-busy; nessuna azione su snapshot non valido |
| ready | dati correnti e azioni consentite |
| empty | messaggio specifico e CTA realmente valida |
| locked | lucchetto, requisito o permesso mancante |
| unavailable | parametro/servizio non disponibile; null non diventa 0 |
| invalid | evidenziare campo/risorsa e rimedio |
| quote_changed | mostrare differenze e richiedere nuova conferma |
| submitting | bloccare doppio click, attesa risposta autoritativa |
| committed | ricevuta con ID; aggiornare query senza ricommit |
| running | job server, progressione e countdown |
| completed | risultato autorevole, link al lotto/asset se pertinente |
| failed | motivo, esito effettivo e recovery sicuro |

Offline: indicare snapshot non aggiornato e impedire commit non supportato; non simulare avanzamento economico. Retry lettura sicuro; retry mutazione con medesima idempotency key quando previsto dal backend, prima riconciliare esito incerto. Sessione scaduta: login, ripristino route, nessun invio automatico. Le azioni senza preventivo economico (navigazione, filtri) non richiedono QuoteSummary. Nessun bottone finto: se non implementato in prototipo, dichiararlo; in prodotto le sole azioni consentite devono funzionare. Stato locked distinto da assenza di implementazione.

## 6. Formattazione e preventivi

Italiano, EUR con separatori locali (es. € 284.500,00), precisione contestuale senza perdere valore contabile. Prezzi unitari possono richiedere più decimali secondo servizio; non arrotondare i calcoli nel componente. Percentuali da frazioni una sola volta; distinguere _pct e _pp secondo Master. Tempi reali (es. 2h 15m), ore operative (es. 2.500 kg/h operative) e annate sempre distinti; timestamp UTC server con fuso esplicito in UI. Date biologiche non spacciate per date calendario reale. Quantità fisica e disponibile non sinonimi. Q numerica distinta da classe e analisi. Costi storici distinti da prezzi correnti. Null visualizzato «Non disponibile» con ragione, zero visualizzato 0. Mostrare stime come tali, non promesse.

Preventivo: oggetto/scope → input e unità → costi e componenti → durata/ETA → disponibilità e riserve → conseguenze e warnings → conferma esplicita. Backend valida atomicamente quantità, capacità, lock, permessi, versione e liquidità. Non ricalcolare formule economiche nei componenti grafici; eventuali preview non autoritative devono essere marcate. Per parametri richiesti mancanti, bloccare solo operazione dipendente. Per quote mutate, non confermare silenziosamente nuovo prezzo. Per capacità: occupied include stock impegnato ancora presente; reservedAdditional indica solo spazio aggiuntivo non già occupato; free = total − occupied − reservedAdditional nel perimetro definito dal server. Non sommare due volte.

## 7. Asset e immagini

Percorso `references/ux/OE-001.png` … `OE-100.png` per mockup (registro canonico). Asset runtime separati in `public/assets/` con manifest codice famiglia/SKU, variante visiva, file, alt, dimensioni. Non rinominare asset già catalogati senza mapping. FR/CR e altre famiglie con livelli: S/M/L/XL sono raggruppamenti grafici, non SKU economici autonomi. Se asset mancante, placeholder neutro con nome e codice; non usare un altro macchinario come se fosse quello corretto. Foto ritagliate con object-fit, miniature senza testo sovrapposto incorporato, proporzioni preservate. Ottimizzare formati e lazy loading per immagini non critiche; logo originale e icone vettoriali quando disponibili. Non caricare i 100 screenshot nella build runtime.

## 8. Struttura implementativa proposta

```text
src/ui/
  tokens.css
  primitives/
  components/        # 26 componenti canonici
  patterns/          # liste, dettagli, preventivi, wizard
  shell/
  fixtures/          # solo dev/test, non runtime
src/features/        # adapter e controller per dominio
src/routes/          # Navigation.json, route canoniche
references/ux/       # immagini di riferimento, non runtime
public/assets/       # asset gioco per codice
```

Un solo export per componente canonico; alias o wrapper sottili ammessi senza duplicare logica. TypeScript strict, valori e stati tipizzati, adapter per dati API; stack del Master di riferimento, nessun cambio obbligatorio. Creare una pagina interna di preview componenti (solo dev, non menu giocatore) o Storybook se utile. Fixture distinte per scenario, mai aggregare esempi dei 100 mockup in un'unica azienda. Test visuali con dati stabili, test funzionali con backend. CSS token unici, nessun colore arbitrario nei feature module salvo asset o grafici con palette centralizzata. No duplicazione desktop/mobile dei calcoli, delle mutazioni o delle regole. Aggiornare registro se cambiano le associazioni, non modificare Navigation.json per accomodare un'immagine errata.

## 9. Checklist di accettazione per Claude

- Tutti i 26 componenti documentati, implementati una sola volta e importabili; i 100 ID usano quelli indicati dal registro.
- Header/sidebar condivisi, nove destinazioni e profilo, route e link coerenti, focus/scroll preservati.
- Test visivi su viewport indicati e zoom 200%; nessun overflow globale, nessuna CTA coperta, dati lunghi in italiano.
- Verificare contrasto WCAG AA: testo normale almeno 4,5:1, grande e indicatori/controlli pertinenti almeno 3:1. Verificare tutte le combinazioni effettive, non solo token. Stato non solo colore; navigazione tastiera, focus, nomi accessibili, riduzione motion.
- Testare loading, empty, locked, unavailable, invalid, quote_changed, submitting, committed, running, completed, failed; simulare offline, doppio click, concorrenza, sessione scaduta.
- Testare formati kg/L/ha/m²/pallet/annate, tempi, valuta, null, numeri negativi, stime e dati mancanti; nessun valore Balance duplicato.
- Testare preventivi, ritorno da dialog, idempotenza, server authority, notifiche, scope e vincoli di dominio.
- Audit dei 100 mockup finali: confrontare ID, identità visiva, componenti, meccaniche; correggere screenshot o adattare UI senza alterare Master/Balance. Registrare eccezioni approvate. Nessuna schermata dichiarata implementata solo perché ha un mockup.

## 10. Stato e prossimi passi

Questo file non certifica l'accessibilità dell'app, né implementa o testa componenti React. Palette originaria proposta dal Master UX, nuovi colori semantici, font, spaziature e breakpoint sono scelte grafiche proposte. Il confronto visivo è limitato ai riferimenti disponibili, non ai 100 mockup definitivi. I riferimenti ai componenti sono verificati strutturalmente contro UX_Registry.json. La copertura delle azioni del motore resta oggetto di Functional_Coverage.csv; non dedurre copertura completa dalla presenza di immagini. Non modificare i file motore o gli altri registri in questa fase.

### Fonti locali verificate (SHA-256)

- `UX_Master.md` — `547c2584faef29467b22fb52adcf8bfa8f9ce03442f30ba79abc58656ba39091`
- `Navigation.json` — `e6b0f2877302e2ac96a92e58c0bf36b627f2c0619c7c4179a5ab6df3a0b143d0`
- `UX_Registry.json` — `e5413bb4d3963242a53903500e92bb35de12ae1f31f6625cb81ab47a7f03a321`
- `Olive_Empire_Master_v3.5.22(1).md` — `49916a4f3691cd1d8b05a623df904db14d5d16be52bc36abb4b85c1f0ee169fa`
- `Olive_Empire_45_Prompt_UX_v3522.md` — `bb96e08178b055563386631f4fedf855b0906235a13cdc60519116db2c8ef6b2`
- `Olive_Empire_55_Prompt_UX_46-100_v3522.md` — `492993f6040ab497a69ce21e26c6bdeb32976a2fac566636892f26191f9e72ee`
