-- Retail belongs to the company, never to the industrial lease. Preserve balances, history and lot IDs.
ALTER TABLE com_retail_centers ADD COLUMN district_id text;
UPDATE com_retail_centers c SET district_id=s.district_id FROM ind_sites s WHERE s.id=c.site_id;
ALTER TABLE com_retail_centers ALTER COLUMN district_id SET NOT NULL;
UPDATE com_retail_centers SET tenure='owned', lease_id=NULL, life_annate=30 WHERE status IN ('building','active') AND tenure='rented';
UPDATE storage_locations s SET site_ref=NULL FROM com_retail_centers c WHERE c.location_id=s.id AND s.type='retail_center';
DROP INDEX com_retail_one_per_site;
CREATE UNIQUE INDEX com_retail_one_per_site ON com_retail_centers(company_id,site_id) WHERE status IN ('building','active');
CREATE TABLE com_retail_expansions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), center_id uuid NOT NULL REFERENCES com_retail_centers(id),
 world_id uuid NOT NULL, company_id uuid NOT NULL, from_level integer NOT NULL CHECK(from_level>=1),
 to_level integer NOT NULL CHECK(to_level=from_level+1), cost_eur numeric(18,2) NOT NULL CHECK(cost_eur>0),
 started_at timestamptz NOT NULL, ready_at timestamptz NOT NULL CHECK(ready_at>=started_at),
 status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed')),
 idempotency_key text NOT NULL, FOREIGN KEY(company_id,world_id) REFERENCES companies(id,world_id), UNIQUE(company_id,idempotency_key)
);
CREATE UNIQUE INDEX com_retail_expansion_running ON com_retail_expansions(center_id) WHERE status='running';
