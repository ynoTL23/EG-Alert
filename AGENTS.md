# AGENTS.md

Guidance for AI agents working in this repository.

## What this is

A single Cloudflare Worker that posts Epic Games Store's weekly free games to a
Discord webhook on a cron trigger. Eight source files, no npm dependencies at
runtime, no framework, one test file. It does call five services: Epic's
promotions API, the Cloudflare Images binding (draws the embed image), the
jsdelivr CDN (the image's font), the Discord webhook, and a D1 database (the
giveaway history).

This project does not need a router, a logger, a DI container, or an HTTP client
library. If a change seems to call for one, it is probably the wrong change.

## Commands

```sh
npm run dev           # local server; GET / runs the job immediately
npm run check         # typecheck + crons + lint + format, to check work mid-change
npm run check:crons   # cron must clear Epic's winter rotation
npm run typecheck     # tsc --noEmit
npm run lint          # eslint (type-aware)
npm run lint:fix      # eslint --fix
npm run format        # prettier --write
npm run format:check  # prettier --check
npm run deploy        # publish to Cloudflare
npm run secrets       # set DISCORD_WEBHOOK_URL in production
```

**A fresh worktree has no `node_modules`.** Run `npm install` first: without it
`npm run check` fails with `TS2688: Cannot find type definition file`, and the
pre-commit hook below is not installed.

**Assume `npm run dev` is already running.** Don't start it, and don't start a
second one on another port — Wrangler reloads on save, so edits are already live
at <http://localhost:8787>. To exercise a change, just `curl` it. If the server
turns out not to be running, say so and let the user start it rather than
launching it yourself.

**A Lefthook `pre-commit` hook enforces the checks** (`lefthook.yml`). It runs
`eslint --fix` and `prettier --write` on the staged files, re-stages whatever
they fixed, runs `check:crons` when `wrangler.jsonc` is staged, then
type-checks the whole project; any failure aborts the commit.
`npm install` installs the hook via Lefthook's `postinstall`, but a failed
install only prints a warning. Confirm the hook is live with
`npx lefthook run pre-commit --all-files` — on a clean tree, because it
`git add`s every file it touches, including your unstaged edits.

Re-staging also means a commit built with `git add -p` gets the _whole_ file
once a fixer touches it, unstaged hunks included. And `glob_matcher: doublestar`
in `lefthook.yml` is load-bearing: under the default matcher the lint glob
matches nothing, and a job with no files is skipped, which looks like a pass.

**Never pass `--no-verify`** (or set `LEFTHOOK=0`) unless the user explicitly
tells you to. A failing hook means the commit is wrong; fix the code. Bypassing
the hook to reach a green commit is the failure it exists to prevent.

Formatting is Prettier's job and linting is ESLint's; the two don't overlap
(`eslint-config-prettier` turns off the stylistic rules). Don't hand-format code
to match, and don't argue with Prettier — run `npm run format`. `wrangler.jsonc`
is exempt: Prettier would add JSON5 trailing commas to it, so it's in
`.prettierignore` and maintained by hand.

Two type-aware rules are switched off in `eslint.config.js`, each with the
reason inline — `require-await` (the `scheduled` handler uses `ctx.waitUntil`
by design) and `no-unnecessary-type-assertion` (it misreads the `as` on
`res.json()` in `epic.ts`). Both flagged correct code. Read the comment before
re-enabling either.

## Layout

| File                     | Responsibility                                          |
| ------------------------ | ------------------------------------------------------- |
| `src/index.ts`           | Entrypoint: cron handler, manual trigger, orchestration |
| `src/epic.ts`            | Fetch + filter Epic's promotions feed                   |
| `src/discord.ts`         | Build the embed, POST to the webhook                    |
| `src/webp.ts`            | Build the WebP attached to the embed, splice animations |
| `src/collage.ts`         | Draw the collage and slideshow frames in the binding    |
| `src/history.ts`         | Record each run's giveaways in D1, after the post       |
| `migrations/`            | D1 schema (`wrangler d1 migrations apply`)              |
| `src/webp.test.ts`       | Tests for `buildImage()` against a fake binding         |
| `src/constants.ts`       | Values used by more than one module                     |
| `src/types.ts`           | Types used by more than one module                      |
| `wrangler.jsonc`         | Worker config and cron triggers                         |
| `scripts/check-crons.ts` | Fails when the cron can race Epic's rotation            |
| `lefthook.yml`           | Pre-commit hook: lint, format, crons, typecheck         |

Keep fetching, formatting, and dispatch in their own files. `epic.ts` should not
know Discord exists.

`constants.ts` and `types.ts` are for genuinely shared values only — currently
the free-games page URL, `formatPrice()` (embed text and image price tags) and
`FreeGame`. A constant or type used in one file stays in that file. Don't turn
either into a dumping ground, and don't add barrel files.

`fetchFreeGames()`, `sendToDiscord()` and `buildImage()` each take a trailing `doFetch` argument
defaulting to the global `fetch`. It exists so they can be exercised against
recorded responses instead of the live network — pass it in tests, omit it
everywhere else. Don't route it through a client object or a DI container.
`sendToDiscord()` and `buildImage()` also take the `IMAGES` binding, passed
down from `env` the same plain way; tests hand in a fake.

There is no `npm test` yet, and `node --test src/webp.test.ts` fails: Node's
type stripping does not map the `./webp.js` import specifiers onto `.ts`
files. Bundle first:
`npx esbuild src/webp.test.ts --bundle --platform=node --format=esm --outfile=<tmp>/webp.test.mjs`,
then `node --test <tmp>/webp.test.mjs`.

## Things that will bite you

**One cron, no schedule guard — this is deliberate.** Epic rotates the free
games at 11:00 AM Eastern, and the rotation follows DST: 15:00 UTC in summer,
16:00 UTC in winter. Cloudflare crons are UTC-only, so the one cron in
`wrangler.jsonc` must clear the winter instant; `check:crons` enforces at
least 10 minutes. A run that fires too early logs a stale feed and posts
nothing. If that happens in winter, push the minute later. Landing after the
rotation is the requirement; an exact local minute is not, which is why the old
second cron and `shouldSendNow()` guard were removed. Both past races are
written up under "About the schedule" in `README.md`.

**Write the cron weekday as `THU`, never as a number.** Cloudflare follows
Quartz numbering, where 1 = Sunday and Thursday is `5` — not the 0 = Sunday
convention most cron systems use. This shipped as `1 14 * * 4` for two weeks,
which is a perfectly valid expression that fires on **Wednesday**.
`check:crons` rejects any weekday spelled otherwise.

**Don't lower `compatibility_date` to make `npm run dev` start.** If the date in
`wrangler.jsonc` is newer than the runtime bundled with the installed Wrangler,
the local server refuses to boot:

```
This Worker requires compatibility date "2026-08-13", but the newest date
supported by this server binary is "2026-07-29".
```

Upgrade Wrangler instead (`npm i -D wrangler@latest`). The date reflects the
runtime behaviour the Worker is written against; walking it backwards to satisfy
a stale local binary changes semantics to fix a tooling problem. Deploys are not
affected — Cloudflare's edge runtime is always current.

**The Worker must never decode an image.**
Epic's CDN resizes, the `IMAGES` binding draws every tile, label and border
(`src/collage.ts`), and the Worker only writes RIFF headers around the
already-encoded frames (`src/webp.ts`). This is not a stylistic choice. A cron trigger on the free
plan gets **10ms of CPU**, and decoding one JPEG costs 100-300ms. `fetch()` and
binding calls run outside the isolate and don't count toward that budget, which
is the only reason this fits. Any change that decodes, composites, or re-encodes
pixels in the Worker will blow the limit.

Don't move transcoding back to a public proxy. wsrv.nl did the job until
2026-11-27, when it began answering 403 to every request from the deployed
Worker while serving the same URLs to everyone else; any proxy behind Cloudflare
can block Worker traffic that way. The binding is on the Images Free plan: no
zone needed, 5,000 unique transformations a month, where unique means the same
source and parameters, counted once per calendar month. Each `.output()` is one;
a run spends 2-4 for a collage or one per game for a slideshow, plus the
headline measurement, which repeats each week and so counts once a month. Past
the cap the binding throws `9422`, which `buildImage()` turns into a post with
Epic's own picture of the first game.

Compositing pictures into one frame has to happen in the binding (`draw()`
overlays one image on another), never in the Worker. A grid built from frames
at their own offsets was tried and reverted: clients with autoplay disabled
render frame 0 and stop, so viewers saw a single tile against black. The
collage is one `draw()`-built still picture for that reason, and the six-plus
slideshow keeps one complete frame per game.

**The Images binding has limits its docs don't mention.** `src/collage.ts` is
shaped by these, all found against the real binding:

- **10 entries per request.** Every `transform()` and `draw()` in a chain
  counts, nested ones included, and the 11th fails with `9432: Bad request: 10
"transforms" maximum`. `compose()` splits a long chain into passes, carrying
  the canvas between them as PNG through the binding. A slideshow frame uses
  exactly 10, so any new layer on it costs a second request per frame.
- **Images must be drawn before text.** In one request the binding pairs an
  image drawn after a `text()` draw with the wrong transforms: the workerd
  wrapper numbers text and image draws in one sequence, the backend numbers
  images first. Tiles go first, labels after; a pass that needed an image after
  a label would have to start a new request.
- **A handle can be drawn once.** Reusing one fails with `9525:
ImageTransformer consumed`, which is why layers build their handles when
  applied.
- **Fonts are an https URL and nothing else.** `text()` without `font` fails;
  `{ family }`, a bare family name and `local()` fail with `9432`; a `data:`
  URL fails with `9419 ... not allowed`. There are no system fonts. The font is
  Saira Condensed from Fontsource on jsdelivr, pinned to a version so its
  metrics can't change under the measured headline width.
- **`text()` has no glyph fallback.** Characters the font lacks render as
  nothing; U+0336 combining strikethrough was tried for struck-out prices and
  drew nothing.
- **Testing needs the real binding.** `getPlatformProxy()` has no
  `IMAGES.text`, and an inline `{ type: "images", remote: true }` binding
  passed to `unstable_startWorker()` silently runs the local simulator, which
  ignores `draw()`. Point `unstable_startWorker({ config })` at a Wrangler
  config with `"images": { "binding": "IMAGES", "remote": true }`; that calls
  the account's real binding and spends real transformations. `wrangler.jsonc`
  sets `remote` for the same reason: without it `npm run dev` gets the
  simulator, and every label fails with `9523: ... expected image in request,
got null`.

**Discord shows embed images at 400x225 on desktop.** Anything that isn't 16:9
letterboxes inside that box (a 32:9 strip shrinks to 400x115), so every layout
is 16:9, and label sizes are chosen to land at 13px or more after the shrink:
1/4 for the 1600x900 collage, 1/2 for 800x450 slideshow frames.

**Every frame must stand alone.**
GIF/WebP autoplay is a client-side accessibility setting that the API cannot
override, so assume a good share of viewers only ever see frame 0. A frame that
only makes sense after the ones before it is a frame most people never see.

**Epic image URLs need `resize=1`.**
`?w=480` alone is silently ignored — the request falls through to S3 and returns
the full multi-megabyte original. `?resize=1&w=480` hits Akamai and returns a
resized image. `w`+`h` is a bounding box, not a crop, so an aspect ratio that
disagrees with the source comes back the wrong size. `heroCarouselVideo` entries
in `keyImages` carry a `com.epicgames.video://` URL rather than an image.

**`discountPercentage: 0` means free, not "no discount".**
It is the _resulting_ percentage. The code checks
`price.totalPrice.discountPrice === 0` instead, which is unambiguous. Don't
"fix" this to look for `100`.

**`originalPrice: 0` means "no list price", not "worth nothing".**
Epic reports zero for free-to-play titles and for mystery and sale giveaways of
paid games (Hogwarts Legacy, DEATHLOOP): 19 of 92 giveaways across 54 archived
weeks. `fmtPrice.originalPrice` is the string `"0"` in those cases, which is
truthy. `listPrice()` in `src/epic.ts` reads the integer and turns zero into
null, so the game posts with no price. The claim-all total needs _every_ game in
the button priced: a partial sum would sit under a count that includes the
unpriced game. Zero is the only unusable price that stays silent; `listPrice()`
warns on any other (not USD, wrong decimals, not a positive integer) so a
changed payload is noticed.

**Don't format prices with `Intl.NumberFormat`.**
Constructing the first one loads locale data: ~10ms measured in Node, against a
10ms CPU budget for the whole cron run. `formatPrice()` in `src/constants.ts` uses
`toFixed(2)`, which is enough because the request pins `country=US` and
`listPrice()` drops anything that isn't US cents. Changing the country means
revisiting both.

**`productSlug` is frequently `null`, and `urlSlug` is sometimes a raw hex id.**
Store URLs are built from `catalogNs.mappings[].pageSlug` (falling back to
`offerMappings`), because those are what the storefront actually resolves. A
32-char hex slug is an internal id and will 404. `resolveSlug()` in `src/epic.ts`
handles this — verified against live API data where the featured free game had a
`null` `productSlug`.

**Discord silently drops buttons without `with_components=true`.**
A webhook created in Server Settings is not application-owned, and Discord
ignores its `components` field unless the POST URL carries
`?with_components=true` — HTTP 200, message posted, button absent, nothing
logged. `sendToDiscord()` adds the param in code. Don't move it into
`DISCORD_WEBHOOK_URL`: the secret must stay exactly what Discord's UI copies,
or the next rotation silently loses the button. Only link buttons (style 5)
work this way, and they are always grey — any coloured style needs a
`custom_id` and an application to receive the click.

**Epic's feed includes games that are not currently free.**
It returns upcoming promotions and unrelated discounts alongside the live
giveaway. Both a live promotional window _and_ a zero price are required.

## Debugging production

Production logs and traces live in Workers Observability. Query them with the
Cloudflare MCP `execute` tool: `POST
/accounts/{account_id}/workers/observability/telemetry/query` with
`view: "events"`, a `timeframe` in epoch milliseconds, and a filter on
`$metadata.service` = `eg-alert`. Retention is days, not weeks: on 2026-11-26
a query back to September returned only that day's run. Copy the evidence into
the commit or issue while it still exists.

An empty run logs an error, `No free games currently listed`, preceded by a
warning that summarises the feed. That summary names the cause. `(already
past: stale feed)` means the cron raced the rotation. Live free windows with
nothing at price 0 mean Epic changed the payload.

## Secrets

`DISCORD_WEBHOOK_URL` is a bearer credential — anyone holding it can post to the
channel.

- Local: `.dev.vars` (gitignored). Never commit it, never paste its contents into
  a file, commit message, log line, or PR description.
- Production: a Wrangler secret, set via `npm run secrets`.
- `.dev.vars.example` is the tracked template and must only ever contain
  placeholders.

If a real webhook URL ends up anywhere tracked by git, say so plainly rather than
quietly removing it — it needs to be regenerated in Discord, since rewriting the
file does not un-leak it.

## Conventions

- TypeScript, ES modules, `strict` plus `noUncheckedIndexedAccess`.
- Epic's payload is untrusted input: keep the optional chaining and defensive
  types in `epic.ts` rather than asserting with `!` or `as`.
- Comments should explain _why_ — the API quirks above are the reason most of the
  non-obvious code exists. Don't strip them.
- Failures should be loud in logs but must never post a broken or empty embed to
  Discord.

## Committing

The commit message convention lives in the global `CLAUDE.md`. Repo specifics:

- The `pre-commit` hook runs the checks — see Commands above. Never bypass it
  with `--no-verify` unless told to.
- This repo has no test suite, so the commit message is where verification
  evidence lives. Prior commits record mutation checks and hour-by-hour
  comparisons against the old implementation; match that bar for anything
  touching the schedule.
- `origin` is a private GitHub repo (`ynoTL23/EG-Alert`) with issues enabled.
  Reference one in a footer — `Refs: #12`, or `Closes: #12` — when the commit
  resolves it; omit the footer when there is no issue, and never invent a
  number. Push only when asked.
- Never put a real `DISCORD_WEBHOOK_URL` in a commit message — see Secrets
  above.
