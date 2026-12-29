import { FastDlDtoSchema, SetFastDlInputSchema } from "./fastdl";
import { type ApiRoute, route, SERVER_PATH as S } from "./openapi-route";

/**
 * FastDL of Source games (`./fastdl`). Gated by the `fastdl` release
 * (`./release`): until released they are not mounted and in no document.
 */
export const FASTDL_ROUTES: readonly ApiRoute[] = [
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/fastdl`,
		release: "fastdl",
		response: FastDlDtoSchema,
		since: "v7",
		summary: "FastDL of a Source game: state, address and published files",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		body: SetFastDlInputSchema,
		method: "PUT",
		path: `${S}/fastdl`,
		release: "fastdl",
		response: FastDlDtoSchema,
		since: "v7",
		summary:
			"Turn FastDL on or off (off removes the public copies of the files)",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "POST",
		path: `${S}/fastdl/sync`,
		release: "fastdl",
		response: FastDlDtoSchema,
		since: "v7",
		summary: "Copy changed files to FastDL now (it also happens on its own)",
		tag: "Servers",
	}),
];
