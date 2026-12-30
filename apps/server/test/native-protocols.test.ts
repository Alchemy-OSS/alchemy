import { expect, test } from "bun:test";

import { allowedNativeProtocols } from "../src/app";

/** #191: `/polar/success` hands the browser to an app, never to a web site. */
test("a web origin in NATIVE_APP_ORIGINS opens no web address", () => {
	const allowed = allowedNativeProtocols({
		nativeAppOrigins: ["https://app.example.test", "acme://", "not a url"],
		nodeEnv: "production",
	});
	expect([...allowed].sort()).toEqual(["acme:", "alchemy:"]);
});
