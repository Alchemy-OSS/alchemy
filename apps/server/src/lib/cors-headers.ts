import { CLIENT_CAPABILITIES_HEADER } from "@alchemy/shared/api";
import { API_KEY_HEADER } from "@alchemy/shared/api-keys";
import { REQUEST_ID_HEADER } from "@alchemy/shared/tracing";

/** Request headers a browser on another origin may send to the API. */
export const CORS_ALLOW_HEADERS = [
	"Content-Type",
	"Authorization",
	API_KEY_HEADER,
	CLIENT_CAPABILITIES_HEADER,
	REQUEST_ID_HEADER,
	// #64: a create retried with the same key makes one server.
	"Idempotency-Key",
];
