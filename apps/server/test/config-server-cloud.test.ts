import { describe, expect, test } from "bun:test";

import type { AppConfig } from "../src/config";
import { assertServerCloud, serverCloudOf } from "../src/config-server-cloud";
import type { CoercedEnvSchema } from "../src/env";

const env = (values: Partial<CoercedEnvSchema>) => values as CoercedEnvSchema;
const azure = {} as NonNullable<AppConfig["azure"]>;

describe("SERVER_CLOUD", () => {
	test("defaults to Azure with the Azure driver, else Hetzner", () => {
		expect(serverCloudOf(env({ PROVISIONER_DRIVER: "azure" }))).toBe("azure");
		expect(serverCloudOf(env({ PROVISIONER_DRIVER: "local" }))).toBe("hetzner");
		expect(
			serverCloudOf(env({ PROVISIONER_DRIVER: "local", SERVER_CLOUD: "azure" }))
		).toBe("azure");
	});

	test("azure needs the AZURE_* block and the azure, local or none driver", () => {
		const ok = {
			azure,
			provisionerDriver: "local",
			serverCloud: "azure",
		} as const;
		expect(() => assertServerCloud(ok)).not.toThrow();
		expect(() =>
			assertServerCloud({ ...ok, provisionerDriver: "azure" })
		).not.toThrow();
		// Sells nothing (it boots only with starts paused).
		expect(() =>
			assertServerCloud({ ...ok, provisionerDriver: "none" })
		).not.toThrow();
		expect(() => assertServerCloud({ ...ok, azure: null })).toThrow(
			"AZURE_* variables"
		);
		expect(() =>
			assertServerCloud({ ...ok, provisionerDriver: "ovh" })
		).toThrow("PROVISIONER_DRIVER=azure");
		expect(() =>
			assertServerCloud({
				azure: null,
				provisionerDriver: "ovh",
				serverCloud: "hetzner",
			})
		).not.toThrow();
	});
});
