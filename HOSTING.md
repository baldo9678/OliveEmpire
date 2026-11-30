# Olive Empire su un sito (Render + Neon)

La demo a turni gira su un indirizzo fisso, per esempio `https://oliveempire.onrender.com`, senza Codespace e senza installare nulla. Servono due account gratuiti, entrambi creabili con il proprio GitHub.

## 1. Database (Neon)

1. Vai su https://neon.tech e scegli **Sign up** → **Continue with GitHub**.
2. Crea un progetto: nome `oliveempire`, regione **Europe (Frankfurt)**, PostgreSQL 17.
3. Nella schermata del progetto premi **Connect**, **disattiva «Connection pooling»** e copia la stringa di connessione (inizia con `postgresql://`, contiene `sslmode=require`). Serve la connessione diretta: quella con il pooler non regge i blocchi che il gioco usa durante le migrazioni.

## 2. Sito (Render)

1. Vai su https://render.com e scegli **Get Started** → **GitHub**; autorizza l'accesso al repository `OliveEmpire`.
2. Premi **New** → **Blueprint**, scegli il repository `OliveEmpire` e conferma: Render legge `render.yaml`.
3. Quando chiede `DATABASE_URL`, incolla la stringa di Neon e premi **Apply**.
4. Il primo avvio richiede alcuni minuti (installazione e compilazione). Quando lo stato diventa **Live**, apri l'indirizzo `https://….onrender.com` mostrato in alto.

## Come funziona

- La partita resta salvata nel database Neon: si riprende da dove la si è lasciata, anche dopo giorni.
- Dopo 15 minuti senza visite il sito si addormenta: la prima apertura successiva attende circa un minuto.
- Ogni aggiornamento del codice su `main` viene pubblicato da solo. La partita non riparte da zero quando cambia il catalogo: dal M01-a (migrazione v3.5.22) l'aggiornamento del catalogo dei mondi non avviene più all'avvio e richiede il comando esplicito `pnpm demo -- --upgrade-worlds`; senza, la demo si ferma con un messaggio.
- Salvaguardia M01-a: se il codice pubblicato contiene migrazioni SQL non ancora applicate, la demo le applica a Neon solo se su Render è impostata la variabile `OLIVE_DB_AUTHORIZED` uguale al nome del database Neon (es. `neondb`); altrimenti si ferma senza modificare il database. Fare prima il backup (branch Neon), poi impostare la variabile, poi rimuoverla dopo l'avvio.
- Il mondo e il tempo di gioco sono condivisi: chi apre il sito e preme «Avanza» fa avanzare il tempo per tutti. È una demo di prova, non un server pubblico.
