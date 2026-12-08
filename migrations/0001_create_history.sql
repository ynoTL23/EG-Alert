-- Migration number: 0001 	 2026-12-07

-- One row per Epic offer. Everything but first_seen_at is refreshed on every
-- run, so it reflects the latest copy of the feed.
CREATE TABLE games (
  offer_id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT,
  store_url TEXT NOT NULL,
  seller TEXT,
  -- From customAttributes, which carries them for few games (1 of 12 in the
  -- feed on 2026-12-07).
  developer TEXT,
  publisher TEXT,
  offer_type TEXT,
  description TEXT,
  image_wide TEXT,
  image_tall TEXT,
  -- JSON arrays: category paths, and tag ids as Epic sends them (no names).
  categories TEXT NOT NULL,
  tags TEXT NOT NULL,
  first_seen_at TEXT NOT NULL
);

-- One row per free window of an offer.
CREATE TABLE giveaways (
  id INTEGER PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES games (offer_id),
  start_date TEXT NOT NULL,
  end_date TEXT,
  -- What listPrice() makes of the price: null when Epic gives none usable.
  list_price_cents INTEGER,
  -- Epic's raw originalPrice and currency, so a zero-price giveaway can be
  -- told apart from a missing price.
  price_raw_cents INTEGER,
  currency TEXT,
  posted_at TEXT NOT NULL,
  post_ok INTEGER NOT NULL CHECK (post_ok IN (0, 1)),
  UNIQUE (offer_id, start_date)
);

CREATE INDEX giveaways_start_date ON giveaways (start_date);
