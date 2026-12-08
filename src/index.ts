import { fetchFreeGames } from "./epic.js";
import { sendToDiscord } from "./discord.js";
import { recordHistory } from "./history.js";

export interface Env {
  DISCORD_WEBHOOK_URL: string;
  IMAGES: ImagesBinding;
  DB: D1Database;
}

async function run(env: Env, now: Date): Promise<Response> {
  if (!env.DISCORD_WEBHOOK_URL) {
    throw new Error(
      "DISCORD_WEBHOOK_URL is not set. Add it to .dev.vars locally, or run `npm run secrets` to set it in production.",
    );
  }

  // A game without a cart fragment can't be claimed from Discord, so it isn't
  // posted at all. Epic has never omitted the ids for a live giveaway; warn so
  // the first time it does is noticed.
  const games = (await fetchFreeGames(now)).filter((game) => {
    if (game.offer === null) {
      console.warn(`Skipping "${game.title}": no offer id, so no claim link.`);
    }
    return game.offer !== null;
  });

  if (games.length === 0) {
    // Error, not info: every Thursday has a giveaway, so an empty run is a
    // failure. The warning logged just before it says why.
    console.error("No free games currently listed; skipping Discord post.");
    return new Response("No free games found.", { status: 200 });
  }

  // sendToDiscord() throws whenever the post did not go out. History is
  // written after the attempt either way, and the original error still
  // propagates; recordHistory() never throws over it.
  let postOk = false;
  try {
    await sendToDiscord(env.DISCORD_WEBHOOK_URL, games, env.IMAGES);
    postOk = true;
  } finally {
    await recordHistory(env.DB, games, postOk);
  }

  const titles = games.map((g) => g.title).join(", ");
  console.log(`Posted ${games.length} free game(s): ${titles}`);
  return new Response(`Posted: ${titles}`, { status: 200 });
}

export default {
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = new Date(event.scheduledTime);

    ctx.waitUntil(
      run(env, now).catch((err) => {
        console.error("Scheduled run failed:", err);
        throw err;
      }),
    );
  },

  /**
   * Manual trigger for testing — visit the worker URL to force a post
   * without waiting for Thursday.
   */
  async fetch(_req: Request, env: Env): Promise<Response> {
    try {
      return await run(env, new Date());
    } catch (err) {
      console.error("Manual run failed:", err);
      return new Response(`Error: ${(err as Error).message}`, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
