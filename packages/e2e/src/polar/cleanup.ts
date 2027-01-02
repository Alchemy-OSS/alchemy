/**
 * Ends and deletes what a Polar sandbox run made, found by the run's tag, so
 * it also works when the run stopped half way:
 *
 *   bun src/polar/cleanup.ts
 *
 * Orders and refunds cannot be deleted in Polar; they stay, without a customer.
 */
import { PolarSandbox } from "./api";
import { BUYER_PREFIX } from "./run";

const polar = new PolarSandbox();
const problems: string[] = [];

async function attempt(
	what: string,
	run: () => Promise<unknown>
): Promise<void> {
	try {
		await run();
		process.stdout.write(`done: ${what}\n`);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		problems.push(`${what}: ${message}`);
	}
}

await attempt("delete the run's webhook", async () => {
	for (const id of await polar.runWebhooks()) {
		await polar.deleteWebhook(id);
	}
});

await attempt("find the run's customers", async () => {
	for (const { email, id } of await polar.customers(BUYER_PREFIX)) {
		await attempt(`end the subscriptions of ${email}`, async () => {
			for (const subscription of await polar.customerSubscriptions(id)) {
				await polar.revoke(subscription.id);
			}
		});
		await attempt(`delete ${email}`, () => polar.deleteCustomer(id));
	}
});

await attempt("archive the run's products", async () => {
	for (const id of await polar.runProducts()) {
		await polar.archiveProduct(id);
	}
});

for (const problem of problems) {
	process.stderr.write(`not cleaned up: ${problem}\n`);
}
process.exit(problems.length > 0 ? 1 : 0);
