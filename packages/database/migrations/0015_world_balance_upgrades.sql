-- v3.5.1 §1, §12: nessun reset dei progressi. Un mondo su una versione di catalogo precedente viene
-- aggiornato alla versione del codice con una procedura transazionale e ripetibile: i riferimenti ai
-- cataloghi versionati (regioni, cultivar, sistemi, vivaio, terreni, categorie, tariffe) passano alle
-- righe equivalenti della nuova versione per chiave naturale. Ogni aggiornamento resta registrato.
CREATE TABLE world_balance_upgrades (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  from_version  text NOT NULL,
  to_version    text NOT NULL,
  remapped_rows integer NOT NULL DEFAULT 0,
  upgraded_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (world_id, from_version, to_version)
);
CREATE FUNCTION world_balance_upgrades_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'world_balance_upgrades è immutabile'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER world_balance_upgrades_no_update BEFORE UPDATE OR DELETE ON world_balance_upgrades
  FOR EACH ROW EXECUTE FUNCTION world_balance_upgrades_immutable();
