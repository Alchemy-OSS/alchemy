import { describe, expect, test } from "bun:test";

import { ADOPTED_SERVER_CODE, assertAdoptedUpdate } from "../src/lib/adopted";

/** #94: settings that cannot apply to an adopted server are refused. */
describe("assertAdoptedUpdate", () => {
	const adopted = { adopted: { at: new Date(), unit: "titan-tf2.service" } };
	const created = { adopted: null };

	const refusal = (fn: () => void) => {
		try {
			fn();
		} catch (error) {
			return error as { code?: string; message: string; status?: number };
		}
		return null;
	};

	test("refuses startup variables on an adopted server", () => {
		const error = refusal(() =>
			assertAdoptedUpdate(adopted, { variables: { SRCDS_MAXPLAYERS: "24" } })
		);
		expect(error?.code).toBe(ADOPTED_SERVER_CODE);
		expect(error?.message).toContain("startup variables");
	});

	test("refuses turning on sleep or wake on connect", () => {
		expect(
			refusal(() =>
				assertAdoptedUpdate(adopted, { autoHibernate: { enabled: true } })
			)?.code
		).toBe(ADOPTED_SERVER_CODE);
		expect(
			refusal(() =>
				assertAdoptedUpdate(adopted, { autoWake: { enabled: true } })
			)?.code
		).toBe(ADOPTED_SERVER_CODE);
	});

	test("allows what works on an adopted server", () => {
		expect(refusal(() => assertAdoptedUpdate(adopted, {}))).toBeNull();
		expect(
			refusal(() => assertAdoptedUpdate(adopted, { variables: {} }))
		).toBeNull();
		expect(
			refusal(() =>
				assertAdoptedUpdate(adopted, { autoHibernate: { enabled: false } })
			)
		).toBeNull();
	});

	test("leaves servers Alchemy created alone", () => {
		expect(
			refusal(() =>
				assertAdoptedUpdate(created, {
					autoHibernate: { enabled: true },
					variables: { SRCDS_MAXPLAYERS: "24" },
				})
			)
		).toBeNull();
	});
});
