# M12-B08 — Backlog UX consolidato

Data 2026-12-15. Nessun restyling generalizzato: elenco di interventi puntuali, da approvare uno per uno. La priorità vale per il gioco, non per l'aspetto.

| ID | Schermata | Intervento | Origine | Priorità | Stato |
|---|---|---|---|---|---|
| UX-B07-01 | OE-019 / OE-063 maturazione | Assistente industriale: vasca pronta; decadimento in attesa dell’avvio, con perdita in Q e in euro | M12-B07-A (N2) | alta | aperto |
| UX-B08-01 | OE-029 Centro vendita | Scheda «Canali di vendita» (fisico ed e-commerce affiancati, stato e stock condiviso) in colonna laterale, come il mockup. Oggi l’e-commerce è in fondo alla pagina | audit visivo B08 | media | aperto |
| UX-B08-02 | OE-029, OE-025 | Prezzi negli input con 2 decimali, non 4 (es. 13.5000) | audit visivo B08 | bassa | aperto |
| UX-B08-03 | Commesse, GDO | Scelta della referenza nell’offerta di gara da elenco del magazzino ammesso al canale, non da testo libero | collaudo B08 | alta | **fatto** (`CommercialB07Pages.tsx`) |
| UX-B08-04 | Centro vendita | Banner DEC-251 aggiornato («approvata», tutte le famiglie in sandbox) | audit visivo B08 | alta (testo non veritiero) | **fatto** |
| UX-B08-05 | Commesse, reputazione | Qualità «esclusa (nessuna merce consegnata)» nella tabella delle annate | delibera B08 | alta | **fatto** |
| UX-B08-06 | OE-027, OE-082 | Agenti e fiere: azioni bloccate con il motivo N11 aggiornato (non più «acquisizione non implementata») | B08 | alta | **fatto** |
| UX-B08-07 | Tutte | Illustrazioni dei mockup (centro vendita, stabilimenti, aste), icone di prodotto per SKU, logo approvato, fotografie di login e dashboard | asset mancanti | media | aperto (servono gli asset originali) |
| UX-B08-08 | 76 schermate | Caricare i mockup mancanti; scegliere le varianti di OE-024 e OE-058; rinominare con il codice OE | `docs/m12-b08/mockup_mappatura.csv` | media | aperto (proprietario) |
| UX-B08-09 | Commesse, GDO | Calendario delle consegne in forma grafica (linea del tempo), oltre alla tabella | collaudo B08 | bassa | aperto |
| UX-B08-10 | Mercato, sfuso | Indicatore visivo del limite individuale e del residuo del distretto (barra), oltre al testo | collaudo B08 | bassa | aperto |
| UX-B08-11 | Navigazione | Il pannello GDO vive dentro «Commesse B2B»: valutare una scheda propria se le gare crescono (richiede di modificare `Navigation.json`, che è un contratto) | B07-B | bassa | aperto (serve approvazione) |

Verifiche responsive di questa milestone: nessuno scorrimento orizzontale a 390 px su Mercato, Commesse e Centro vendita (e2e-b07b).
