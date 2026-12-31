import { describe, expect, it } from "bun:test";
import { PASSKEY_ERROR_CODES } from "@alchemy/shared/account-security";
import {
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";

import {
	passkeyErrorMessage,
	passkeySignInMessage,
	toPasskeyError,
} from "./passkey-errors";

const PASSWORD_INSTEAD = /sign in with your password/i;
const CLOSED_PROMPT = [
	"AUTH_CANCELLED",
	"ERROR_CEREMONY_ABORTED",
	"ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
];

describe("passkeyErrorMessage", () => {
	it("says nothing was made when the browser prompt was closed", () => {
		for (const code of CLOSED_PROMPT) {
			expect(passkeyErrorMessage({ code, status: 400 })).toBe(
				"No passkey was made. Try again when you're ready."
			);
		}
	});

	it("explains each refusal of the API", () => {
		for (const code of Object.values(PASSKEY_ERROR_CODES)) {
			expect(
				passkeyErrorMessage({ code, message: "raw", status: 400 })
			).not.toBe("raw");
		}
	});

	it("uses the password texts for the password", () => {
		expect(passkeyErrorMessage({ code: "INVALID_PASSWORD", status: 400 })).toBe(
			"That is not your current password"
		);
		expect(passkeyErrorMessage({ status: 429 })).toBe(
			"Too many tries. Wait a few minutes and try again."
		);
	});

	it("keeps status and code for the page", () => {
		const error = toPasskeyError({ code: "SESSION_NOT_FRESH", status: 403 });
		expect(error.status).toBe(403);
		expect(error.code).toBe("SESSION_NOT_FRESH");
	});
});

describe("passkeySignInMessage", () => {
	it("always points back to the password", () => {
		for (const code of [...CLOSED_PROMPT, "PASSKEY_NOT_FOUND", "SOMETHING"]) {
			expect(passkeySignInMessage({ code, status: 400 })).toMatch(
				PASSWORD_INSTEAD
			);
		}
	});

	it("names the connection when there was no answer (#299)", () => {
		expect(
			passkeySignInMessage({ code: NETWORK_ERROR_CODE, status: 503 })
		).toBe(NETWORK_ERROR_TEXT);
	});

	it("asks to wait when there were too many tries", () => {
		expect(passkeySignInMessage({ status: 429 })).toBe(
			"Too many tries. Wait a minute and try again."
		);
	});
});
