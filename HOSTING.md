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
- Ogni aggiornamento del codice su GitHub viene pubblicato da solo. Se cambia il catalogo di bilanciamento la partita di prova riparte da zero.
- Il mondo e il tempo di gioco sono condivisi: chi apre il sito e preme «Avanza» fa avanzare il tempo per tutti. È una demo di prova, non un server pubblico.
