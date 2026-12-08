/** A currently-free Epic giveaway, as produced by `epic.ts` and rendered by `discord.ts`. */
export interface FreeGame {
  title: string;
  url: string;
  /**
   * The `1-<namespace>-<id>` cart fragment for this game. Null when Epic omits
   * either id. `discord.ts` turns it into a per-game link, and joins several
   * with `&` into one claim-all link.
   */
  offer: string | null;
  /** 16:9 key art: one tile of the collage, or one slideshow frame. */
  imageUrl: string | null;
  /** The live promotional window, ISO 8601. The image's date chip reads both. */
  startDate: string | null;
  endDate: string | null;
  /** Usual price in US cents, never zero. Null when Epic gives no list price. */
  price: number | null;
  /** Catalog facts recorded by `history.ts`; nothing renders them. */
  details: GameDetails;
}

/** What `epic.ts` copies from Epic's feed for the history tables, unchecked. */
export interface GameDetails {
  offerId: string | null;
  namespace: string | null;
  slug: string | null;
  seller: string | null;
  developer: string | null;
  publisher: string | null;
  offerType: string | null;
  description: string | null;
  /** https URLs of the `OfferImageWide` and `OfferImageTall` key images. */
  imageWide: string | null;
  imageTall: string | null;
  categories: string[];
  /** Numeric ids as strings; the feed carries no tag names. */
  tags: string[];
  /** Epic's `originalPrice` as sent, zero included, and its currency. */
  priceRaw: number | null;
  currency: string | null;
}
