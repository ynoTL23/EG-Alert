import { FREE_GAMES_PAGE_URL } from "./constants.js";
import type { FreeGame, GameDetails } from "./types.js";

const FREE_GAMES_URL =
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions";

const STORE_BASE = "https://store.epicgames.com/en-US/p/";

interface DiscountSetting {
  /** Only "PERCENTAGE" seen in the wild. */
  discountType?: string | null;
  /** The *resulting* percentage: 0 means free. Absent under `appliedRules`. */
  discountPercentage?: number | null;
}

interface PromotionalOffer {
  startDate?: string | null;
  endDate?: string | null;
  discountSetting?: DiscountSetting | null;
}

/** Both `promotionalOffers` and `upcomingPromotionalOffers` nest one level. */
interface PromotionalOfferGroup {
  promotionalOffers?: PromotionalOffer[] | null;
}

/**
 * The `keyImages` types seen in the live feed. `heroCarouselVideo` is the odd
 * one out: its "url" is a `com.epicgames.video://` reference rather than an
 * image, which is why `pickImage()` filters on the scheme.
 *
 * `(string & {})` keeps the union open — Epic adds and retires types without
 * warning (`DieselStoreFrontWide` used to be here and is now gone), and an
 * unrecognised one should not fail the build. The named members still
 * autocomplete and still catch typos in the lists below.
 */
type KeyImageType =
  | "OfferImageWide"
  | "OfferImageTall"
  | "Thumbnail"
  | "featuredMedia"
  | "heroCarouselVideo"
  | "OgImage"
  | (string & {});

interface KeyImage {
  type?: KeyImageType | null;
  /** Points at an image file, except on `heroCarouselVideo`. */
  url?: string | null;
}

/**
 * The offer kinds seen in the live feed. Open-ended for the same reason as
 * `KeyImageType`: Epic ships new ones without warning and an unrecognised
 * value should fall through the `ADD_ON` filter, not fail the build.
 */
type OfferType = "BASE_GAME" | "ADD_ON" | "BUNDLE" | (string & {});

interface Mapping {
  pageSlug?: string | null;
  /** "productHome" under `catalogNs`, "offer" under `offerMappings`. */
  pageType?: string | null;
}

interface TotalPrice {
  /** Minor units — 1999 is $19.99. Zero is the free-giveaway signal. */
  discountPrice?: number | null;
  /** Zero on many live giveaways — see `listPrice()`. */
  originalPrice?: number | null;
  voucherDiscount?: number | null;
  discount?: number | null;
  currencyCode?: string | null;
  currencyInfo?: { decimals?: number | null } | null;
  fmtPrice?: {
    originalPrice?: string | null;
    discountPrice?: string | null;
    intermediatePrice?: string | null;
  } | null;
}

/**
 * One element of `data.Catalog.searchStore.elements`. Everything is optional
 * and nullable on purpose: this is untrusted input, and Epic both omits fields
 * and nulls them out (`promotions` is null on a quarter of the feed).
 */
interface Element {
  title?: string | null;
  id?: string | null;
  namespace?: string | null;
  description?: string | null;
  effectiveDate?: string | null;
  offerType?: OfferType | null;
  expiryDate?: string | null;
  viewableDate?: string | null;
  status?: string | null;
  isCodeRedemptionOnly?: boolean | null;
  keyImages?: KeyImage[] | null;
  seller?: { id?: string | null; name?: string | null } | null;
  productSlug?: string | null;
  urlSlug?: string | null;
  url?: string | null;
  items?: Array<{ id?: string | null; namespace?: string | null }> | null;
  customAttributes?: Array<{
    key?: string | null;
    value?: string | null;
  }> | null;
  categories?: Array<{ path?: string | null }> | null;
  tags?: Array<{ id?: string | null }> | null;
  catalogNs?: { mappings?: Mapping[] | null } | null;
  offerMappings?: Mapping[] | null;
  price?: {
    totalPrice?: TotalPrice | null;
    lineOffers?: Array<{
      appliedRules?: Array<{
        id?: string | null;
        endDate?: string | null;
        discountSetting?: DiscountSetting | null;
      }> | null;
    }> | null;
  } | null;
  promotions?: {
    promotionalOffers?: PromotionalOfferGroup[] | null;
    upcomingPromotionalOffers?: PromotionalOfferGroup[] | null;
  } | null;
}

interface FreeGamesResponse {
  data?: {
    Catalog?: {
      searchStore?: {
        elements?: Element[] | null;
        paging?: { count?: number | null; total?: number | null } | null;
      } | null;
    } | null;
  } | null;
}

/**
 * Epic's `productSlug` is null for a lot of offers, and `urlSlug` is
 * sometimes a raw hex id ("a6dcabac79154e218bd3c7d4a8cad8a7") that 404s on
 * the storefront. The mapping pageSlugs are the reliable source, so prefer
 * those and only fall back to the slug fields.
 */
function resolveSlug(el: Element): string | null {
  const mapped =
    el.catalogNs?.mappings?.[0]?.pageSlug ?? el.offerMappings?.[0]?.pageSlug;
  if (mapped) return mapped;

  // A 32-char hex urlSlug is an internal id, not a storefront path.
  const slug = el.productSlug ?? el.urlSlug ?? null;
  if (!slug || /^[0-9a-f]{32}$/i.test(slug)) return null;
  return slug.replace(/\/home$/, "");
}

/**
 * The promotional window covering `now`, or null when none does.
 *
 * Epic returns the offers in a group unordered — a live window can be listed
 * after windows months away — so "the first endDate" is not the current one.
 * Both the free check and the expiry shown in Discord come from this single
 * lookup, which is what keeps them describing the same window.
 */
function activeOffer(el: Element, now: Date): PromotionalOffer | null {
  const t = now.getTime();
  for (const group of el.promotions?.promotionalOffers ?? []) {
    for (const offer of group?.promotionalOffers ?? []) {
      if (!offer?.startDate || !offer.endDate) continue;
      const start = new Date(offer.startDate).getTime();
      const end = new Date(offer.endDate).getTime();
      if (t >= start && t < end) return offer;
    }
  }
  return null;
}

/**
 * An offer is free right now when it has a live promotional window AND the
 * price actually resolves to zero. `discountPercentage` here is the
 * *resulting* percentage (0 = free, 50 = half price), which reads backwards,
 * so the price check is what we lean on.
 */
function isFreeNow(el: Element, now: Date): boolean {
  if (el.price?.totalPrice?.discountPrice !== 0) return false;
  return activeOffer(el, now) !== null;
}

/**
 * The storefront's cart is addressed by `1-<namespace>-<id>` fragments. Both
 * ids are required, and Epic leaves them off some entries, so this is null
 * rather than a half-built fragment.
 */
function offerFragment(el: Element): string | null {
  if (!el.namespace || !el.id) return null;
  return `1-${el.namespace}-${el.id}`;
}

/**
 * `keyImages` includes `heroCarouselVideo` entries whose "url" is a
 * `com.epicgames.video://` scheme, not an image. They would 404 in an embed and
 * break anything that resizes them, so only real http(s) URLs qualify.
 */
function pickImage(
  el: Element,
  preferred: readonly KeyImageType[],
): string | null {
  const images = (el.keyImages ?? []).filter((img) =>
    img?.url?.startsWith("https://"),
  );
  for (const type of preferred) {
    const hit = images.find((img) => img?.type === type);
    if (hit?.url) return hit.url;
  }
  return images[0]?.url ?? null;
}

/** The https URL of one key image type, with no fallback to another type. */
function keyImage(el: Element, type: KeyImageType): string | null {
  const hit = el.keyImages?.find(
    (img) => img?.type === type && img.url?.startsWith("https://"),
  );
  return hit?.url ?? null;
}

/**
 * The catalog facts kept for history. Copied as Epic sends them: nothing here
 * feeds the post, so nothing needs checking beyond the types.
 */
function gameDetails(el: Element, slug: string | null): GameDetails {
  const attr = (key: string) =>
    el.customAttributes?.find((a) => a?.key === key)?.value ?? null;
  const total = el.price?.totalPrice;
  return {
    offerId: el.id ?? null,
    namespace: el.namespace ?? null,
    slug,
    seller: el.seller?.name ?? null,
    developer: attr("developerName"),
    publisher: attr("publisherName"),
    offerType: el.offerType ?? null,
    description: el.description ?? null,
    imageWide: keyImage(el, "OfferImageWide"),
    imageTall: keyImage(el, "OfferImageTall"),
    categories: (el.categories ?? []).flatMap((c) => c?.path ?? []),
    tags: (el.tags ?? []).flatMap((t) => t?.id ?? []),
    priceRaw: total?.originalPrice ?? null,
    currency: total?.currencyCode ?? null,
  };
}

/**
 * What the game normally costs in US cents, or null when Epic doesn't say.
 *
 * Zero is not a price. Epic reports it for free-to-play titles and also for
 * mystery and sale giveaways of paid games (Hogwarts Legacy, DEATHLOOP), and
 * the two can't be told apart here. Its `fmtPrice` string is the truthy "0" in
 * both cases, which is why this reads the integer instead.
 *
 * The request pins `country=US`, so anything but US cents is not a price
 * `discord.ts` knows how to write. Zero is expected and stays quiet; anything
 * else unusable warns, so a changed payload shows in the logs instead of
 * silently dropping every price. The post still goes out without one.
 */
function listPrice(el: Element): number | null {
  const total = el.price?.totalPrice;
  const cents = total?.originalPrice;
  if (cents === 0) return null;

  if (
    total?.currencyCode === "USD" &&
    total.currencyInfo?.decimals === 2 &&
    typeof cents === "number" &&
    Number.isSafeInteger(cents) &&
    cents > 0
  ) {
    return cents;
  }

  const seen = JSON.stringify({
    currencyCode: total?.currencyCode,
    decimals: total?.currencyInfo?.decimals,
    originalPrice: cents,
  });
  console.warn(`Posting "${el.title}" without a price: unusable ${seen}.`);
  return null;
}

/**
 * One line explaining an empty result, so the logs alone can tell the causes
 * apart. An upcoming free window whose start has already passed means Epic
 * served a pre-rotation copy of the feed (2026-11-26: fetched 61s after the
 * rotation). Live free windows with nothing at price 0 point at a changed
 * payload; no upcoming free window at all is a week without a giveaway.
 */
function describeFeed(feed: Element[], now: Date): string {
  // Untrusted like the rest: a null entry must not turn the diagnostic itself
  // into the exception.
  const elements = feed.filter(Boolean);
  // Sales share the feed and its window lists. Only a 0% window (the resulting
  // percentage, so free) says anything about the giveaway.
  const isFree = (offer: PromotionalOffer | null | undefined) =>
    offer?.discountSetting?.discountPercentage === 0;

  const live = elements.filter((el) => isFree(activeOffer(el, now))).length;
  const zero = elements.filter(
    (el) => el.price?.totalPrice?.discountPrice === 0,
  ).length;
  const next = Math.min(
    ...elements
      .flatMap((el) => el.promotions?.upcomingPromotionalOffers ?? [])
      .flatMap((group) => group?.promotionalOffers ?? [])
      .filter(isFree)
      .map((offer) => Date.parse(offer?.startDate ?? ""))
      .filter(Number.isFinite),
  );

  let upcoming = "no upcoming free window";
  if (Number.isFinite(next)) {
    upcoming = `next free window starts ${new Date(next).toISOString()}`;
    if (next <= now.getTime()) upcoming += " (already past: stale feed)";
  }
  return `${elements.length} elements, ${live} live free windows, ${zero} at price 0, ${upcoming}`;
}

// Widest-first: the slideshow's frames are 16:9, and `Thumbnail` is portrait,
// so it only earns its place as a last resort.
const IMAGE_TYPES: readonly KeyImageType[] = [
  "OfferImageWide",
  "OgImage",
  "Thumbnail",
];

/**
 * `doFetch` defaults to the global, so callers never have to pass it. It
 * exists so the Epic payload quirks handled below can be exercised against
 * recorded responses without hitting the live API.
 */
export async function fetchFreeGames(
  now = new Date(),
  doFetch: typeof fetch = fetch,
): Promise<FreeGame[]> {
  const res = await doFetch(
    `${FREE_GAMES_URL}?locale=en-US&country=US&allowCountries=US`,
    { headers: { "User-Agent": "eg-alert (Cloudflare Worker)" } },
  );

  if (!res.ok) {
    throw new Error(`Epic API returned ${res.status} ${res.statusText}`);
  }

  const body: FreeGamesResponse = await res.json();

  const elements = body.data?.Catalog?.searchStore?.elements ?? [];

  const games: FreeGame[] = [];
  const seen = new Set<string>();

  for (const el of elements) {
    if (!el?.title || !isFreeNow(el, now)) continue;

    // Epic lists add-ons and editions alongside the base giveaway; the
    // base game is the one people actually want linked.
    if (el.offerType === "ADD_ON") continue;

    // Titles collide (remakes ship under the original's name), so key on the
    // offer id. Title is only the fallback when Epic leaves the ids off.
    const offer = offerFragment(el);
    const key = offer ?? el.title;
    if (seen.has(key)) continue;
    seen.add(key);

    const slug = resolveSlug(el);
    const window = activeOffer(el, now);

    games.push({
      title: el.title,
      url: slug ? `${STORE_BASE}${slug}` : FREE_GAMES_PAGE_URL,
      offer,
      imageUrl: pickImage(el, IMAGE_TYPES),
      startDate: window?.startDate ?? null,
      endDate: window?.endDate ?? null,
      price: listPrice(el),
      details: gameDetails(el, slug),
    });
  }

  if (games.length === 0) {
    console.warn(
      `Epic feed has no free games at ${now.toISOString()}: ${describeFeed(elements, now)}.`,
    );
  }

  return games;
}
