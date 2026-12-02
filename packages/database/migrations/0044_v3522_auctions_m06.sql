-- M06-S03 (Master §11): aste degli asset individuali. Prezzo di partenza del venditore, durata e rilancio minimo da
-- `market.auction_*`, commissione per tipo da `market.p2p_fee_*` (snapshot all'apertura). La migliore offerta vincola la
-- liquidità dell'offerente (offerta + commissione), rilasciata contestualmente quando è superata. Niente ritiro dopo la
-- prima offerta. Alla chiusura (AUCTION_CLOSE) il miglior offerente acquisisce automaticamente, altrimenti l'asset torna
-- disponibile al venditore.
CREATE TABLE mkt_auctions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  seller_company_id uuid NOT NULL REFERENCES companies(id),
  asset_type       text NOT NULL CHECK (asset_type IN ('agri_machine','site')),
  asset_id         uuid NOT NULL,
  asset_snapshot   jsonb NOT NULL,
  district_id      text NOT NULL,
  start_price_eur  numeric(18,2) NOT NULL CHECK (start_price_eur > 0),
  min_raise_fraction numeric(10,6) NOT NULL CHECK (min_raise_fraction >= 0),
  fee_key          text NOT NULL,
  fee_rate         numeric(10,6) NOT NULL CHECK (fee_rate >= 0),
  duration_h       numeric(10,4) NOT NULL CHECK (duration_h > 0),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','unsold','cancelled','void')),
  published_at     timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL CHECK (ends_at > published_at),
  best_bid_id      uuid,
  bids_count       integer NOT NULL DEFAULT 0 CHECK (bids_count >= 0),
  closed_at        timestamptz,
  result           jsonb,
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key  text NOT NULL,
  version          integer NOT NULL DEFAULT 1,
  UNIQUE (seller_company_id, idempotency_key),
  CHECK ((status = 'active') = (closed_at IS NULL)),
  CHECK (status <> 'cancelled' OR bids_count = 0)
);
-- un asset in una sola asta attiva
CREATE UNIQUE INDEX mkt_auctions_active_asset ON mkt_auctions(asset_type, asset_id) WHERE status = 'active';
CREATE INDEX mkt_auctions_world_status ON mkt_auctions(world_id, status, ends_at);
CREATE TRIGGER mkt_auctions_engine BEFORE INSERT ON mkt_auctions FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

CREATE TABLE mkt_auction_bids (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id       uuid NOT NULL REFERENCES mkt_auctions(id),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  bidder_company_id uuid NOT NULL REFERENCES companies(id),
  amount_eur       numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  fee_eur          numeric(18,2) NOT NULL CHECK (fee_eur >= 0),
  reserved_eur     numeric(18,2) NOT NULL CHECK (reserved_eur = amount_eur + fee_eur),
  status           text NOT NULL DEFAULT 'leading' CHECK (status IN ('leading','outbid','won','released')),
  placed_at        timestamptz NOT NULL,
  idempotency_key  text NOT NULL,
  UNIQUE (bidder_company_id, idempotency_key)
);
-- una sola offerta in testa per asta
CREATE UNIQUE INDEX mkt_auction_bids_leading ON mkt_auction_bids(auction_id) WHERE status IN ('leading','won');
CREATE INDEX mkt_auction_bids_auction ON mkt_auction_bids(auction_id, placed_at);
CREATE TRIGGER mkt_auction_bids_engine BEFORE INSERT ON mkt_auction_bids FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
ALTER TABLE mkt_auctions ADD CONSTRAINT mkt_auctions_best_bid_fk FOREIGN KEY (best_bid_id) REFERENCES mkt_auction_bids(id);

-- Lineage dei mezzi agricoli ceduti all'asta: età d'origine conservata (niente reset usura); la base contabile del
-- nuovo proprietario è il prezzo pagato, ammortizzato sulla vita residua.
ALTER TABLE agri_machine_assets ADD COLUMN origin_acquired_at timestamptz;
ALTER TABLE agri_machine_assets ADD COLUMN transfers integer NOT NULL DEFAULT 0 CHECK (transfers >= 0);
ALTER TABLE ind_sites ADD COLUMN origin_acquired_at timestamptz;
ALTER TABLE ind_sites ADD COLUMN transfers integer NOT NULL DEFAULT 0 CHECK (transfers >= 0);
