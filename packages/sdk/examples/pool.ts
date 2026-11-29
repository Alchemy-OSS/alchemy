/**
 * Scale a pool of servers to the number of players: wake a sleeping server
 * when the awake ones are nearly full, and put empty spares back to sleep.
 * A sleeping server keeps its data.
 *
 *   ALCHEMY_API_URL=https://api.example.com ALCHEMY_API_KEY=agc_... bun examples/pool.ts <server-id> <server-id> ...
 *
 * The key needs the View console and Power permissions on those servers.
 */
import { Alchemy, type GameServer, isApiError } from "../src/index";

/** Wake another server when the awake ones are this full. */
const WAKE_AT = 0.8;
/** Empty servers kept awake so the next players do not wait for a wake. */
const WARM_SPARES = 1;
const CHECK_EVERY_MS = 60_000;

const poolIds = process.argv.slice(2);
if (poolIds.length < 2) {
	throw new Error("Usage: pool.ts <server-id> <server-id> ...");
}
const client = new Alchemy();

interface Member {
	max: number;
	online: number;
	server: GameServer;
}

async function inspect(id: string): Promise<Member> {
	const server = await client.servers.get(id);
	if (server.status !== "active") {
		return { max: 0, online: 0, server };
	}
	try {
		const { stats } = await client.servers.stats(id);
		return {
			max: stats?.players?.max ?? 0,
			online: stats?.players?.online ?? 0,
			server,
		};
	} catch (error) {
		// Still starting: counts as awake with nobody on it yet.
		if (isApiError(error, "agent_offline")) {
			return { max: 0, online: 0, server };
		}
		throw error;
	}
}

async function reconcile(): Promise<void> {
	const pool = await Promise.all(poolIds.map(inspect));
	const awake = pool.filter((m) => m.server.status === "active");
	const starting = pool.filter((m) =>
		["waking", "provisioning", "installing", "queued"].includes(m.server.status)
	);
	const asleep = pool.filter((m) => m.server.status === "hibernated");
	const slots = awake.reduce((sum, m) => sum + m.max, 0);
	const online = awake.reduce((sum, m) => sum + m.online, 0);
	const fill = slots > 0 ? online / slots : 1;
	console.log(
		`${new Date().toISOString()} ${online}/${slots} players, ${awake.length} awake, ${starting.length} starting, ${asleep.length} asleep`
	);

	const [next] = asleep;
	if (fill >= WAKE_AT && starting.length === 0 && next) {
		console.log(`  waking ${next.server.name}`);
		await client.servers.wake(next.server.id);
		return;
	}
	const empty = awake.filter((m) => m.online === 0);
	const spare = empty.slice(WARM_SPARES);
	// Only shrink when the rest of the pool would still have room.
	const last = spare.at(-1);
	if (last && awake.length > 1) {
		const remaining = slots - last.max;
		if (remaining > 0 && online / remaining < WAKE_AT) {
			console.log(`  putting ${last.server.name} to sleep`);
			await client.servers.hibernate(last.server.id);
		}
	}
}

for (;;) {
	await reconcile().catch((error) => console.error("pool:", error));
	await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
}
