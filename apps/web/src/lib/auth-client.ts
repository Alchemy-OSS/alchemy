import { passkeyClient } from "@better-auth/passkey/client";
import { polarClient } from "@polar-sh/better-auth/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { SERVER_URL } from "@/lib/api-request";

export const authClient = createAuthClient({
	baseURL: SERVER_URL,
	plugins: [
		passkeyClient(),
		polarClient(),
		// v6 L8: `twoFactor.*` (enable, verify, backup codes). The sign-in form
		// reads `twoFactorRedirect` itself so it can keep `?next=`.
		twoFactorClient(),
	],
});
