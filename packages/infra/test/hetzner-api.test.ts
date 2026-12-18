import { describe, expect, test } from "bun:test";

import {
	type FetchLike,
	HetznerApiError,
	hetznerDelete,
	hetznerGet,
	hetznerList,
	hetznerPost,
} from "../src/hetzner-api";
import { fakeFetch } from "./fake-fetch";

/** The Hetzner Cloud API client: pagination, token, methods and errors. */

describe("Hetzner API client", () => {
	test("follows pagination and sends the token", async () => {
		const seen: string[] = [];
		const items = await hetznerList<{ id: number }>("/servers", "servers", {
			fetch: fakeFetch(
				{
					"/v1/servers": [
						{ meta: { pagination: { next_page: 2 } }, servers: [{ id: 1 }] },
						{ meta: { pagination: { next_page: null } }, servers: [{ id: 2 }] },
					],
				},
				seen
			),
			token: "t",
		});
		expect(items).toEqual([{ id: 1 }, { id: 2 }]);
		expect(seen[1]).toContain("page=2");
	});

	test("POST sends a JSON body and the token", async () => {
		const seen: { init: unknown; url: string }[] = [];
		await hetznerPost(
			"/firewalls/1/actions/apply_to_resources",
			{
				fetch: (url, init) => {
					seen.push({ init, url });
					return Promise.resolve(Response.json({}));
				},
				token: "t",
			},
			{ a: 1 }
		);
		expect(seen[0]?.init).toMatchObject({
			body: '{"a":1}',
			headers: { Authorization: "Bearer t" },
			method: "POST",
		});
		await expect(
			hetznerPost(
				"/x",
				{
					fetch: () => Promise.resolve(new Response("nope", { status: 422 })),
					token: "t",
				},
				{}
			)
		).rejects.toThrow("422");
		await expect(hetznerPost("/x", { token: "" }, {})).rejects.toThrow(
			"token is required"
		);
	});

	test("errors carry the status; a token is required", async () => {
		const failing: FetchLike = () =>
			Promise.resolve(new Response("nope", { status: 403 }));
		const error = await hetznerGet("/pricing", {
			fetch: failing,
			token: "t",
		}).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(HetznerApiError);
		expect((error as HetznerApiError).status).toBe(403);
		expect(hetznerGet("/pricing", { token: "" })).rejects.toThrow("token");
	});
});

describe("Hetzner DELETE", () => {
	test("sends DELETE with the token and reads an empty answer as null", async () => {
		const seen: { init: unknown; url: string }[] = [];
		const body = await hetznerDelete("/images/4", {
			fetch: (url, init) => {
				seen.push({ init, url });
				return Promise.resolve(new Response(null, { status: 204 }));
			},
			token: "t",
		});
		expect(body).toBeNull();
		expect(seen[0]?.url).toBe("https://api.hetzner.cloud/v1/images/4");
		expect(seen[0]?.init).toEqual({
			headers: { Accept: "application/json", Authorization: "Bearer t" },
			method: "DELETE",
			signal: expect.any(AbortSignal),
		});
	});

	test("errors carry the status; a token is required", async () => {
		const error = await hetznerDelete("/servers/1", {
			fetch: () => Promise.resolve(new Response("locked", { status: 423 })),
			token: "t",
		}).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(HetznerApiError);
		expect((error as HetznerApiError).status).toBe(423);
		await expect(hetznerDelete("/servers/1", { token: "" })).rejects.toThrow(
			"token is required for DELETE"
		);
	});
});
