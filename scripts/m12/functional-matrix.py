"""
M12-B01…B10 — Matrice funzionale a dieci stati derivata da docs/Functional_Coverage.csv (418 righe) e dal censimento dei segnaposto.
Derivazione meccanica e riproducibile dai campi del registro (implementazione, test, gate_balance, note, screen_ids) più gli
aggiornamenti verificati in M12-B01 (OVERRIDE). Non è una verifica riga per riga: ogni stato riporta la sua base.
Stati: sì / parziale / no / n.a.   Uso: python3 scripts/m12/functional-matrix.py
"""
import csv, re, pathlib, collections, subprocess
ROOT = pathlib.Path(__file__).resolve().parents[2]
rows = list(csv.DictReader(open(ROOT / 'docs/Functional_Coverage.csv', encoding='utf-8')))

# segnaposto e azioni dichiarate non implementate nel frontend (LockedAction kind not_implemented), per file
census = subprocess.run(['grep', '-rln', 'kind="not_implemented"\\|not_implemented\'', str(ROOT / 'apps/web/src/features')], capture_output=True, text=True).stdout.split()
PLACEHOLDER_OE = {  # OE-ID più vicino che precede la riga nel sorgente (censimento M12-B01)
    'OE-042': 'TutorialPage:52', 'OE-065': 'IndustryPipeline:213', 'OE-067': 'IndustryPipeline:259', 'OE-069': 'IndustryLifecycle:35',
    'OE-058': 'IndustryPages:136', 'OE-021': 'IndustryPages:316,349', 'OE-037': 'ResearchS02:193', 'OE-084': 'CommercialS03Pages:101',
    'OE-096': 'AccountPage:87', 'OE-009': 'ConsortiumPages:149', 'OE-036': 'ConsortiumPages:377'}
# verifiche eseguite in M12-B01 (test di integrazione m12-b01-*, e2e browser e2e-playtest-b01 22/22)
OVERRIDE = {
    'FC-0033': dict(api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B01: finestre esposte, anteprima calibri, raccolta mensa senza impianti (m12-b01-playtest, e2e-playtest-b01)'),
    'FC-0164': dict(api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B01: dialogo raccolta con finestre e destinazione predefinita'),
    'FC-0034': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nota='M12-B01: conferimento interno attivo; destinazione «compratore» resta bloccata (M06/M09, P0-09)'),
    'FC-0259': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nota='M12-B01: selezione lotti raggruppati; vendita fresca solo dal mercato NPC alpha'),
    'FC-0260': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nota='M12-B01: conferimento massivo lotto per lotto; vendita a compratore non attiva'),
    'FC-0047': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B01: ingresso in coda CR dopo conferimento (massa e valore conservati)'),
    'FC-0064': dict(normativa='parziale', backend='parziale', api='parziale', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no',
                    nota='M12-B02: P0-12 sperimentale solo alpha; sfuso conforme al Master (DEC-242), segmenti del registro (DEC-243), domanda sfuso/semilavorati dal potenziale NPC (DEC-246 B, λ sperimentale), semilavorati mensa (DEC-244), vergine sì/lampante no (DEC-247); multiplayer bloccato da P0-12'),
    # M12-B04: acquisizione HoReCa normata (campagna lead → CRM), ordini DEC-253 e partenza nel distretto solo alpha
    'FC-0070': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B04: lead e clienti dal bacino HoReCa condiviso (campagna lead_b2b), capienza uffici; e2e-b2b-b04'),
    'FC-0071': dict(backend='parziale', api='parziale', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B04: campagna lead B2B autorizzabile; Social/Search e agenti ancora bloccati (regola di conversione in ordini e-commerce, DEC-253)'),
    'FC-0196': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B04: autorizzazione della campagna lead B2B con spesa reale su 5400; Social/Search bloccate'),
    'FC-0078': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B04: offerte generate solo con DEC-253 sperimentale (alpha); accettazione dall’interfaccia'),
    'FC-0200': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B04: accettazione dall’interfaccia (e2e-b2b-b04), offerte dal DEC-253 sperimentale'),
    'FC-0080': dict(backend='parziale', api='parziale', frontend='parziale', giocabile='parziale', unit='sì', e2e='no', dec='sì', tech='sì', nonimpl='no', nota='M12-B04: partenza nel distretto (trasporto a carico del cliente) solo alpha, ricavo/credito/incasso verificati in m12-b04-b2b; arrivo non calcolabile (P0-09)'),
    'FC-0077': dict(backend='sì', api='sì', unit='sì', e2e='sì', nota='M12-B04: aggregazione 24 h fino a «pallet pronto» e partenza (m12-b04-b2b); sotto pallet in attesa (e2e-b2b-b04)'),
    # M12-B03: evidenza da e2e-packaged-b03 (16/16) e m12-b03-commerciale (integrazione); vendita al tick solo con il riferimento sperimentale DEC-251 (alpha)
    'FC-0074': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B03: vendita al tick operativa nell’alpha con riferimento sperimentale DEC-251 (solo olio monocultivar); nel registro ufficiale bloccata (MIG-DISC-27/DEC-251)'),
    'FC-0076': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B03: vendite e riscossione 1110→1000 dall’interfaccia (alpha)'),
    'FC-0203': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: costruzione del centro dall’interfaccia (e2e-packaged-b03)'),
    'FC-0204': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: trasferimento dal magazzino della sede (e2e-packaged-b03)'),
    'FC-0205': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: prezzo per referenza salvato dall’interfaccia, riferimento sperimentale mostrato'),
    'FC-0206': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: riscossione senza secondo ricavo (e2e-packaged-b03)'),
    'FC-0327': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: riscossione unica, 1110 azzerato'),
    'FC-0328': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B03: trasferimento dal centro (e2e-packaged-b03)'),
    'FC-0269': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B03: motivo di blocco per lavoro, notifica al blocco e quando risolvibile, riavvio manuale (m12-b03-commerciale)'),
    'FC-0118': dict(backend='sì', api='sì', giocabile='parziale', unit='sì', nota='M12-B03: notifiche IND_JOB_BLOCKED / IND_JOB_RESOLVABLE'),
    'FC-0049': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B02: vasche mature svuotate tornano vuote e riutilizzabili (prima: una sola campagna per vasca); collaudo ST 3 annate, e2e-cycle-b02'),
    'FC-0273': dict(backend='sì', api='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B02: campagne GR in tre annate consecutive (sim 5 modelli) e da sandbox (e2e-cycle-b02)'),
    'FC-0060': dict(unit='sì', e2e='sì', nota='M12-B02: classe e Q determinano il prezzo dello sfuso una sola volta (nodi oil.quality.price_nodes; tetto 79 per il vergine)'),
    'FC-0132': dict(frontend='sì', giocabile='parziale', unit='sì', e2e='sì', nota='M12-B01: preventivo → conferma → commit idempotente sul mercato NPC alpha'),
    # M12-B05-B: deliberazioni approvate (sandbox b05_v1); evidenza m12-b05b (6 test), e2e-b05b 18/18, e2e-alpha e e2e-cycle-b02 sotto b05_v1
    'FC-0074': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='no', nonimpl='no', nota='M12-B05-B: vendita solo ai privati acquisiti (DEC-258), olio e mensa (DEC-251 a, sandbox); senza clienti nessun ricavo (e2e-b05b criteri 8-9)'),
    'FC-0071': dict(backend='parziale', api='parziale', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B05-B: campagne Social/Search privati e lead B2B autorizzabili; agenti e fiere non implementati; retention bloccata (fattori di soddisfazione non definiti)'),
    'FC-0136': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', nota='M12-B05-B: campagne privati e lead B2B'),
    'FC-0194': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', nota='M12-B05-B: preventivo e autorizzazione delle campagne privati con saturazione persistente'),
    'FC-0077': dict(backend='sì', api='sì', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', nota='M12-B05-B: pallet misto HoReCa per famiglia (DEC-261 c, sandbox)'),
    'FC-0080': dict(backend='sì', api='sì', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', dec='sì', tech='no', nonimpl='no', nota='M12-B05-B: partenza e arrivo nel distretto in prima fascia (DEC-260, P0-09 diagonale, sandbox); fuori distretto bloccato (matrice); e2e-b05b criterio 7'),
    'FC-0081': dict(backend='parziale', api='parziale', giocabile='parziale', unit='sì', nota='M12-B05-B: scadenza delle offerte 2 finestre; penalità di ritardo ancora non applicate'),
    'FC-0082': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='parziale', nota='M12-B05-B: P2P di confezionati nello stesso distretto in prima fascia (test m12-b05b distributore)'),
    'FC-0202': dict(backend='parziale', api='parziale', frontend='parziale', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nota='M12-B05-B: spedizione nel distretto (sandbox); interdistrettuale bloccata (P0-09 matrice)'),
    # M12-B06: implementazioni di regole approvate (m12-b06 6 test, m12-b06-modelli, e2e-b06 17/17); ordine: le voci più recenti vincono
    'FC-0064': dict(normativa='parziale', backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B06: offerta NPC di semilavorati (DEC-256 B) e sfuso in sandbox; preventivi senza effetti sul tetto (N3 tecnico); criterio anti-accaparramento da ratificare'),
    'FC-0054': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', nota='M12-B06: semilavorati NPC in fusti PK04 interi travasati in vasca; IBC dello sfuso (B05B)'),
    'FC-0058': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B06: conservazione applicata anche alla vendita NPC e al realizzo NRV; clock dal trattamento originale'),
    'FC-0067': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='parziale', dec='sì', tech='sì', nonimpl='no', nota='M12-B06: trasferimenti di confezionati fra sedi e resi nello stesso distretto in prima fascia (sandbox); fra distretti bloccato (P0-09 matrice)'),
    'FC-0068': dict(backend='sì', api='sì', frontend='parziale', giocabile='parziale', unit='sì', e2e='no', dec='sì', nonimpl='no', nota='M12-B06: reso con viaggio e arrivo (nessun teletrasporto), costo al soggetto previsto; verificato in integrazione (m12-b06, m06)'),
    'FC-0083': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B06: distributore compra confezionati P2P dall’interfaccia e li rivende ai propri privati (e2e-b06)'),
    'FC-0100': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B06: svalutazioni DEC-248-NRV visibili nel bilancio per lotto (e2e-b06 criterio 10)'),
    'FC-0081': dict(backend='parziale', api='parziale', giocabile='parziale', unit='sì', dec='sì', nota='M12-B06: penali di ritardo normate ma senza scadenza di consegna dell’ordine accettato (N10)'),
    # M12-B07-B: deliberazioni N1, N1-bis, N3, N4, N5, N6, N8, N9, N10 (m12-b07b-npc 4, m12-b07b-commerciale 9, e2e-b07b 23/23); sandbox b07_v1
    'FC-0081': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='parziale', dec='sì', nonimpl='no', nota='M12-B07-B N10: scadenza 72 h, ritardo 2%/5% non cumulati, fallimento 10% + annullamento; integrazione m12-b07b-commerciale; sperimentale (sandbox b07_v1)'),
    'FC-0080': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', tech='sì', nonimpl='no', nota='M12-B07-B: partenza nel distretto con scadenze N10; fuori distretto bloccato (P0-09)'),
    'FC-0070': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B07-B N1: soddisfazione per ordine, retention a scaglioni con estrazione deterministica, clienti persi in CRM; sperimentale'),
    'FC-0071': dict(backend='parziale', api='parziale', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B07-B: campagna lead GDO/PL (N9) e e-commerce dalle campagne privati (N8); agenti e fiere restano N11 (M12-B08)'),
    'FC-0074': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B07-B N8: e-commerce del centro, quota fissa 30% sul bacino unico, paniere da AOV, preparazione e commissione; e2e-b07b'),
    'FC-0076': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B07-B N8: ordini online con partenza, arrivo e incasso immediato; canale registrato nelle vendite'),
    # M12-B08: N11 bloccati con motivo aggiornato (decisioni N11-A/N11-F); P0-09 con workflow fuori VPS e prova di prontezza; multiplayer
    'FC-0072': dict(backend='parziale', api='parziale', frontend='sì', giocabile='no', unit='sì', e2e='no', dec='sì', nonimpl='no', nota='M12-B08: anteprima fiera/stand attiva; iscrizione bloccata da N11-F (calendario, sede, clienti, prospect per stand, concorrenza)'),
    'FC-0199': dict(backend='parziale', api='parziale', frontend='sì', giocabile='no', unit='sì', e2e='no', dec='sì', nonimpl='no', nota='M12-B08: anteprima organico agenti attiva; assunzione bloccata da N11-A'),
    'FC-0372': dict(backend='parziale', api='parziale', frontend='sì', giocabile='no', unit='sì', e2e='no', dec='sì', nonimpl='no', nota='M12-B08: come FC-0199 (N11-A)'),
    'FC-0396': dict(backend='parziale', api='n.a.', frontend='n.a.', giocabile='parziale', unit='sì', e2e='parziale', dec='no', tech='sì', nonimpl='no', nota='M12-B08: workflow GitHub Actions per il calcolo fuori VPS, convertitore della proposta per il Balance, prova di prontezza (trasferimento fra distretti con stub di test); matrice non calcolata in questo ambiente'),
    # M12-B09: agenti N11-A, fiere N11-F, trasferimenti T1, rischio delle offerte E1 (sandbox b09_v1; test m12-b09 e e2e-b09)
    'FC-0071': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B09: agenti A1–A7 operativi nella sandbox b09_v1 (fisso anticipato, prospect uniformi, capienza CRM, rinnovo e recesso, commissione sull’incassato); esteri bloccati; regioni non definite nel Balance'),
    'FC-0072': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B09: iscrizione e pagamento prima dell’apertura, calendario sperimentale F1, prospect F4, bacino unico a turni F5, conversione F6; Internazionale ed Expo bloccate'),
    'FC-0199': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B09: assunzione e recesso degli agenti dall’interfaccia (OE-027), copertura esplicita'),
    'FC-0372': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B09: come FC-0199'),
    'FC-0054': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='parziale', dec='no', tech='sì', nonimpl='no', nota='M12-B09 T1: sfuso in IBC e semilavorati in fusti fra sedi proprie nel distretto (andata, travaso, reso del vuoto); fuori distretto solo con P0-09 validata; e2e: requisito della seconda sede'),
    # M12-B10 (sandbox b10_v1; test m12-b10 integrazione e e2e-b10 browser)
    'FC-0071': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='parziale', dec='sì', nonimpl='no', nota='M12-B10: gerarchia geografica approvata con regioni amministrative (Balance 3.5.22.16); commissione totale = max(canale, agente); gare GDO/PL con S_prezzo = 40 × min(1, rif/prezzo) e capacità commerciale effettiva; Direttore assunto dall’interfaccia; gara da Key Account e conferma E1 nel browser dipendono dalle estrazioni (vedi report); Export e International bloccati (segmento non normato)'),
    'FC-0070': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='sì', nonimpl='no', nota='M12-B10: CRM con copertura per distretto, regione, paese; distributori e grossisti esposti con parametri normati, ordini non attivi (frequenza, quantità, WTP non normate)'),
    'FC-0077': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='parziale', dec='sì', nonimpl='no', nota='M12-B10 (collaudo): ordini HoReCa sotto pallet che non completano il gruppo nella finestra falliscono; in una prova browser 185 falliti su 226 e reputazione 8 → decisione da prendere (report §8)'),
    'FC-0054': dict(backend='sì', api='sì', frontend='sì', giocabile='parziale', unit='sì', e2e='sì', dec='no', tech='sì', nonimpl='no', nota='M12-B10: T1 nel browser con due sedi (IBC di olio e fusti di semilavorato), travaso, reso dei vuoti; fuori distretto solo con P0-09 approvata'),
    'FC-0068': dict(backend='sì', api='sì', frontend='sì', giocabile='sì', unit='sì', e2e='sì', nota='M12-B10: reso dei contenitori T1 verificato nel browser («vuoti rientrati»)'),
}
yes = lambda c: 'sì' if c else 'no'
def derive(x):
    impl, test, note = x['implementazione'].lower(), x['test'].lower(), (x['note'] + ' ' + x['implementazione']).lower()
    nonimpl = impl.startswith('non_implementato')
    partial = impl.startswith('parziale') or 'con_blocchi' in impl or impl.startswith('in_corso') or impl.startswith('bloccato')
    tipo = x['tipo']
    back = 'no' if nonimpl else 'parziale' if partial else 'sì'
    api = 'n.a.' if tipo in ('audit',) else back
    ux = tipo.startswith('azione') or tipo == 'lettura'
    fe = 'n.a.' if not ux else ('no' if nonimpl else 'parziale' if partial else 'sì')
    ph = [PLACEHOLDER_OE[s] for s in re.split('[;, ]+', x['screen_ids']) if s in PLACEHOLDER_OE]
    dec = bool(x['gate_balance']) or bool(re.search(r'\bp0-\d|mig-disc|pending|da calibrare|bloccat', note)) or x['stato_copertura'] == 'bloccante_da_calibrare'
    tech = bool(re.search(r'distance_matrix|osrm|p0-09|arriva(no)? con|modulo successivo|m0[6-9]\b|m1[0-1]\b', note))
    gioc = 'no' if nonimpl or fe == 'no' else 'parziale' if (partial or dec or ph) else ('sì' if fe == 'sì' else 'n.a.')
    unit = 'no' if test.startswith('non_eseguito') or not test.strip() else 'sì'
    e2e = 'sì' if re.search(r'e2e|playwright|browser', test) else 'no'
    return dict(normativa='sì' if x['fonte'] else 'no', backend=back, api=api, frontend=fe, giocabile=gioc, unit=unit, e2e=e2e, dec=yes(dec), tech=yes(tech),
                nonimpl=yes(nonimpl), segnaposto='; '.join(ph), nota='')
out = []
for x in rows:
    d = derive(x); d.update(OVERRIDE.get(x['id'], {}))
    out.append({'id': x['id'], 'capitolo': x['capitolo'], 'funzionalita': x['funzionalita'], 'screen_ids': x['screen_ids'], 'tipo': x['tipo'],
                '1_normativa': d['normativa'], '2_backend': d['backend'], '3_api': d['api'], '4_frontend': d['frontend'], '5_accessibile_in_gioco': d['giocabile'],
                '6_test_unitari_integrazione': d['unit'], '7_test_e2e': d['e2e'], '8_bloccata_da_decisione': d['dec'], '9_bloccata_da_dipendenza_tecnica': d['tech'],
                '10_non_implementata': d['nonimpl'], 'segnaposto_ui': d['segnaposto'], 'nota_m12_b01': d['nota'], 'base': 'override verificato M12-B01' if x['id'] in OVERRIDE else 'derivata dal registro'})
dst = ROOT / 'docs/M12_B10_Matrice_Funzionale.csv'
with open(dst, 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
print(f'{len(out)} righe → {dst.relative_to(ROOT)}')
for k in [c for c in out[0] if c[0].isdigit()]:
    print(k, dict(collections.Counter(r[k] for r in out)))
print('file frontend con segnaposto:', len(census))
