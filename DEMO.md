# Olive Empire — demo a turni

La demo usa lo stesso codice del gioco (motore, mercati, NPC, commesse, finanza, interfaccia), con due differenze:

- **il tempo è fermo** e avanza solo quando premi un pulsante nella barra gialla in alto (+20 min, +1 ora, +6 ore, fase successiva, nuova annata). Il server elabora in ordine tutto quello che succede nel frattempo: lavorazioni, meteo, prezzi, NPC, commesse, scadenze, chiusure d'annata;
- **non serve installare un database**: PostgreSQL è incluso e i dati restano nella cartella `.demo` del progetto.

## Senza installare nulla: GitHub Codespaces

1. Apri il repository su github.com.
2. Premi **Code → Codespaces → Create codespace on main**.
3. La prima volta servono 2–3 minuti di preparazione; poi la demo parte da sola e si apre una scheda del browser con il gioco. Se la scheda non si apre, vai nel pannello **Porte**, riga 4000, e premi l'icona del globo.
4. Quando hai finito chiudi la scheda: il codespace si ferma da solo dopo 30 minuti di inattività e la partita resta salvata. Per riprenderla riapri lo stesso codespace da **Code → Codespaces**.

**Aggiornare alla versione nuova.** All'apertura il codespace avvia già una demo nel suo terminale. Per passare a una versione più recente, nel terminale libero scrivi:

```
pnpm demo:stop
git pull
pnpm install
pnpm demo
```

`pnpm demo:stop` chiude la demo già accesa (equivale a Ctrl+C nel suo terminale). Se il catalogo è cambiato, la partita di prova riparte da zero da sola.

Un account GitHub personale ha ogni mese ore gratuite di Codespaces, sufficienti per molte partite di prova.

## Sul proprio computer

### Cosa serve

- **Node.js 22 o più recente**: <https://nodejs.org> (versione LTS).
- **pnpm**: dopo aver installato Node, in un terminale esegui una volta `corepack enable`.

Funziona su macOS (Intel e Apple Silicon), Windows 64 bit e Linux.

### Avvio

1. Estrai lo zip e apri un terminale nella cartella `olive-empire`.
2. La prima volta: `pnpm install`.
3. `pnpm demo`
4. Quando compare «Olive Empire — demo a turni», apri <http://localhost:4000>, registrati e fonda l'azienda.

Per uscire premi `Ctrl+C` nel terminale. Al riavvio con `pnpm demo` riprendi dallo stesso istante di gioco, con la stessa azienda.

Per ricominciare da zero: `pnpm demo:reset`.

## Come provarla

In alto a destra della barra c'è **«Come provare»** con il percorso consigliato di un'annata:

1. **Lunedì**: compra un uliveto adulto in Terreni, poi pota e concima in Agricoltura.
2. **Martedì–giovedì**: trattamenti e irrigazione; guarda la previsione di raccolto.
3. **Venerdì–sabato**: raccogli, crivella, vendi i calibri al Mercato agricolo.
4. **Industria**: costruisci uno stabilimento, installa le macchine, molisci o trasforma, imbottiglia.
5. **Marketing e Commesse**: marchio, referenza, accetta un ordine e consegnalo.
6. **Nuova annata**: chiusura con ammortamenti, costi strutturali e imposta; in Finanza i rendiconti.

La casella **Premium** nella barra attiva il calendario a 14 giorni sul tuo account (solo nella demo).

## Tempi di attesa

Ogni giorno di gioco richiede alcuni secondi di calcolo: a ogni giorno corrispondono 24 aggiornamenti delle commesse, 8 decisioni degli NPC e 8 quotazioni. Un'annata intera richiede circa mezzo minuto. Durante il calcolo la barra mostra «Simulo…».

## Problemi frequenti

- **«La porta 4000 è occupata»**: chiudi l'altro programma oppure avvia con `DEMO_PORT=4100 pnpm demo` (su Windows PowerShell: `$env:DEMO_PORT=4100; pnpm demo`) e apri <http://localhost:4100>.
- **Il terminale è stato chiuso senza Ctrl+C**: al riavvio la demo ferma il database rimasto acceso e riparte. Se non riparte, `pnpm demo:reset` ricomincia da zero, ma cancella la partita.
