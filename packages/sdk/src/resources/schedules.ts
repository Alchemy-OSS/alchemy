import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Schedules extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/schedules", {
			...options,
			params: { id },
		});
	}

	create(
		id: string,
		body: Schemas["CreateScheduleInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/schedules", {
			...options,
			body,
			params: { id },
		});
	}

	update(
		id: string,
		scheduleId: string,
		body: Schemas["UpdateScheduleInput"],
		options?: RequestOptions
	) {
		return this.http.request(
			"patch",
			"/api/servers/{id}/schedules/{scheduleId}",
			{ ...options, body, params: { id, scheduleId } }
		);
	}

	delete(id: string, scheduleId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/schedules/{scheduleId}",
			{ ...options, params: { id, scheduleId } }
		);
	}

	run(id: string, scheduleId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/schedules/{scheduleId}/run",
			{ ...options, params: { id, scheduleId } }
		);
	}
}
