import type { FreeGame } from "./types.js";

// first_seen_at is set on insert and left out of the update on purpose.
const UPSERT_GAME = `
INSERT INTO games (offer_id, namespace, title, slug, store_url, seller,
  developer, publisher, offer_type, description, image_wide, image_tall,
  categories, tags, first_seen_at)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
ON CONFLICT (offer_id) DO UPDATE SET
  namespace = excluded.namespace, title = excluded.title,
  slug = excluded.slug, store_url = excluded.store_url,
  seller = excluded.seller, developer = excluded.developer,
  publisher = excluded.publisher, offer_type = excluded.offer_type,
  description = excluded.description, image_wide = excluded.image_wide,
  image_tall = excluded.image_tall, categories = excluded.categories,
  tags = excluded.tags`;

// A retry or manual trigger lands on the same row. Once a post has succeeded
// the row keeps that success and its time; a later failed re-post can't undo it.
const UPSERT_GIVEAWAY = `
INSERT INTO giveaways (offer_id, start_date, end_date, list_price_cents,
  price_raw_cents, currency, posted_at, post_ok)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
ON CONFLICT (offer_id, start_date) DO UPDATE SET
  end_date = excluded.end_date,
  list_price_cents = excluded.list_price_cents,
  price_raw_cents = excluded.price_raw_cents,
  currency = excluded.currency,
  posted_at = CASE WHEN giveaways.post_ok THEN giveaways.posted_at
    ELSE excluded.posted_at END,
  post_ok = MAX(giveaways.post_ok, excluded.post_ok)`;

/**
 * Records this run's giveaways in one batch, which D1 runs as a transaction.
 * Never throws: the post has already gone out (or failed) by now, and history
 * is not worth failing the run over, so errors are only logged.
 */
export async function recordHistory(
  db: D1Database,
  games: readonly FreeGame[],
  postOk: boolean,
): Promise<void> {
  try {
    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    const giveaways: D1PreparedStatement[] = [];

    for (const game of games) {
      const d = game.details;
      // Both make up a key. index.ts already drops games without an offer id,
      // and a free game always has a window, so this should never skip.
      if (!d.offerId || !d.namespace || !game.startDate) {
        console.error(`History: no offer id or window for "${game.title}".`);
        continue;
      }
      statements.push(
        db
          .prepare(UPSERT_GAME)
          .bind(
            d.offerId,
            d.namespace,
            game.title,
            d.slug,
            game.url,
            d.seller,
            d.developer,
            d.publisher,
            d.offerType,
            d.description,
            d.imageWide,
            d.imageTall,
            JSON.stringify(d.categories),
            JSON.stringify(d.tags),
            now,
          ),
      );
      giveaways.push(
        db
          .prepare(UPSERT_GIVEAWAY)
          .bind(
            d.offerId,
            game.startDate,
            game.endDate,
            game.price,
            d.priceRaw,
            d.currency,
            now,
            postOk ? 1 : 0,
          ),
      );
    }

    // Games first: giveaways reference them.
    if (statements.length) await db.batch([...statements, ...giveaways]);
  } catch (err) {
    console.error("History write to D1 failed; the post is unaffected:", err);
  }
}
