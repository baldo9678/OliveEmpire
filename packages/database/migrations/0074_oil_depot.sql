-- Sede commerciale leggera, additive e compatibile con le sedi esistenti.
ALTER TABLE ind_sites ADD COLUMN site_kind text NOT NULL DEFAULT 'industrial'
  CHECK (site_kind IN ('industrial','oil_depot'));
ALTER TABLE ind_sites ADD CONSTRAINT ind_oil_depot_shape CHECK (site_kind <> 'oil_depot' OR
  (tenure='rented' AND production_level=1 AND warehouse_level=1 AND office_level=1 AND underground_prepared_m2=0 AND intake_policy='oil'));
-- Protegge anche installazioni e trasferimenti da percorsi diversi dall'acquisto NPC.
CREATE FUNCTION ind_oil_depot_assets_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status <> 'retired' AND EXISTS (SELECT 1 FROM ind_sites WHERE id=NEW.site_id AND site_kind='oil_depot')
   AND NOT (NEW.kind='inox' OR (NEW.kind='machine' AND NEW.family='IM')) THEN
   RAISE EXCEPTION 'Deposito olio: sono consentiti solo cisterna inox e imbottigliatrice' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ind_oil_depot_assets_guard BEFORE INSERT OR UPDATE OF site_id, kind, family, status ON ind_assets
FOR EACH ROW EXECUTE FUNCTION ind_oil_depot_assets_guard();
