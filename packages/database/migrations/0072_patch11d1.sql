-- Additive; existing agreed order prices unchanged.
ALTER TABLE com_catalog_items ADD COLUMN IF NOT EXISTS horeca_price_eur numeric(18,4);
ALTER TABLE com_catalog_items ADD COLUMN IF NOT EXISTS distributor_price_eur numeric(18,4);

ALTER TABLE com_agents ADD COLUMN IF NOT EXISTS followup_pct integer NOT NULL DEFAULT 50 CHECK (followup_pct BETWEEN 0 AND 100);
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS followup_count integer NOT NULL DEFAULT 0 CHECK (followup_count BETWEEN 0 AND 2);
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS last_contact_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN IF NOT EXISTS basket_lines jsonb CHECK (basket_lines IS NULL OR (jsonb_typeof(basket_lines)='array' AND jsonb_array_length(basket_lines)>1));

CREATE OR REPLACE VIEW com_b2b_order_lines_v AS
 SELECT o.id AS order_id, (v.ord-1)::integer AS line_no, v.x->>'referenceKey' AS reference_key, (v.x->>'units')::integer AS units, (v.x->>'unitPriceEur')::numeric(14,4) AS unit_price_eur
 FROM com_b2b_orders o CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.basket_lines,jsonb_build_array(jsonb_build_object('referenceKey',o.reference_key,'units',o.units,'unitPriceEur',o.unit_price_eur)))) WITH ORDINALITY AS v(x,ord);
CREATE OR REPLACE VIEW com_b2b_order_values_v AS
 SELECT order_id, sum(units*unit_price_eur) AS value_eur FROM com_b2b_order_lines_v GROUP BY order_id;

UPDATE scheduled_events e SET priority=310 FROM worlds w, alpha_market_worlds a WHERE e.world_id=w.id AND a.world_id=w.id AND (a.params->>'scenario'='m13_v1' OR a.params->>'scenario' LIKE 'm13_v1+%') AND e.status='pending' AND e.type IN ('B2B_ORDER_WINDOW','RETAIL_TICK') AND e.execute_at=w.epoch_at+w.season_seconds*interval '1 second';

CREATE TABLE IF NOT EXISTS com_audience_refresh (world_id uuid NOT NULL REFERENCES worlds(id),district_id text NOT NULL,customer_type text NOT NULL,season_no integer NOT NULL,added integer NOT NULL CHECK(added>0),PRIMARY KEY(world_id,district_id,customer_type,season_no));
