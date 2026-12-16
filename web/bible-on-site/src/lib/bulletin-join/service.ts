import "server-only";
import { query } from "@/lib/api-client";
import { cachedPerKey } from "@/lib/revalidate/tags";
import {
	isJoinChannel,
	JOIN_CHANNELS,
	type JoinChannel,
	validateJoinDestination,
} from "../../../../shared/bulletin-join/index";

export type { JoinChannel };
/**
 * Stable public join routes (#2939).
 *
 * `/dailyBulletin/join/whatsapp` and `/dailyBulletin/join/telegram` are
 * first-party URLs whose destinations an admin edits in the bulletin
 * console — rotating a WhatsApp invitation never requires a deploy. The
 * website only resolves the saved destination; it never accepts a
 * destination from the request. The channel list and the destination
 * validator are the single shared definition in
 * `web/shared/bulletin-join/` — the admin runs the same rules on save
 * that this read boundary runs before every redirect.
 */
export { isJoinChannel, JOIN_CHANNELS, validateJoinDestination };

/**
 * Worst-case staleness of a rotated join destination. The admin console
 * has no website invalidation wiring for join links, so the cached read
 * self-heals on this bound instead of expiring by tag — the same
 * time-bound idiom as the moed catalogue, tightened to a minute because
 * these URLs are the public entry point shared in bulletin mailings.
 */
export const JOIN_STALE_BOUND_SECONDS = 60;

// The destinations change only when an admin edits them, so every hit of
// the shared public join links re-reading the row was one strictly
// unnecessary RDS round-trip per redirect. The read boundary is the
// force-dynamic redirect route alone, which is what allows a time-bound
// cache here at all (see cachedPerKey).
const readJoinDestination = cachedPerKey(
	"bulletin-join-destination",
	(channel: JoinChannel) => channel,
	() => [],
	async (channel: JoinChannel) => {
		const rows = await query<{ destination: string | null }>(
			"SELECT destination FROM tanah_daily_bulletin_join_link WHERE channel = ? AND enabled = TRUE",
			[channel],
		);
		return rows[0]?.destination ?? null;
	},
	JOIN_STALE_BOUND_SECONDS,
);

/**
 * The saved, enabled destination for a join channel, re-validated on read
 * so a hand-edited or corrupt row can never emit an open redirect.
 * `null` means no usable destination is configured.
 */
export async function resolveJoinDestination(
	channel: JoinChannel,
): Promise<string | null> {
	return validateJoinDestination(channel, await readJoinDestination(channel));
}
