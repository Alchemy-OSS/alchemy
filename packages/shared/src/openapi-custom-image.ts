import { CreateServerResponseSchema } from "./api";
import {
	CustomImageDtoSchema,
	SetCustomImageInputSchema,
} from "./custom-image";
import { CreateCustomImageServerInputSchema } from "./custom-image-create";
import { type ApiRoute, route, SERVER_PATH as S } from "./openapi-route";

/**
 * Custom server images of the bring-your-own game (`./custom-image`). Gated
 * by the `custom-images` release (`./release`): until released they are not
 * mounted and in no document.
 */
export const CUSTOM_IMAGE_ROUTES: readonly ApiRoute[] = [
	route({
		agent: { purchase: true },
		auth: "user",
		body: CreateCustomImageServerInputSchema,
		idempotencyKey: true,
		method: "POST",
		path: "/api/servers/custom-image",
		release: "custom-images",
		response: CreateServerResponseSchema,
		since: "v7",
		successStatus: 201,
		summary: "Create a server that runs a public container image",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/custom-image`,
		release: "custom-images",
		response: CustomImageDtoSchema,
		since: "v7",
		summary: "The container image a bring-your-own game runs",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		body: SetCustomImageInputSchema,
		method: "PUT",
		path: `${S}/custom-image`,
		release: "custom-images",
		response: CustomImageDtoSchema,
		since: "v7",
		summary:
			"Run a public container image: its tag is resolved to a digest now (restarts a running server)",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "DELETE",
		path: `${S}/custom-image`,
		release: "custom-images",
		response: CustomImageDtoSchema,
		since: "v7",
		summary:
			"Go back to the Steam app and start command (restarts a running server)",
		tag: "Servers",
	}),
];
