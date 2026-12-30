import type { Operation, RequestOptions, ResponseOf } from "../types";
import { type Body, type Query, Resource } from "./base";

/** A file to upload: its name on the server and its content. */
export interface UploadFile {
	data: Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | string;
	name: string;
}

export class Files extends Resource {
	/** Entries of a directory; `""` is the server's data root. */
	list(id: string, path = "", options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/files", {
			...options,
			params: { id },
			query: { path },
		});
	}

	/** The content of a text file. */
	async read(id: string, path: string, options?: RequestOptions) {
		const { content } = await this.http.request(
			"get",
			"/api/servers/{id}/files/content",
			{ ...options, params: { id }, query: { path } }
		);
		return content;
	}

	write(id: string, path: string, content: string, options?: RequestOptions) {
		return this.http.request("put", "/api/servers/{id}/files/content", {
			...options,
			body: { content, path },
			params: { id },
		});
	}

	mkdir(id: string, path: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/mkdir", {
			...options,
			body: { path },
			params: { id },
		});
	}

	rename(id: string, from: string, to: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/rename", {
			...options,
			body: { from, to },
			params: { id },
		});
	}

	copy(id: string, from: string, to: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/copy", {
			...options,
			body: { from, to },
			params: { id },
		});
	}

	delete(id: string, paths: string[], options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/delete", {
			...options,
			body: { paths },
			params: { id },
		});
	}

	chmod(id: string, path: string, mode: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/chmod", {
			...options,
			body: { mode, path },
			params: { id },
		});
	}

	compress(
		id: string,
		body: Body<"/api/servers/{id}/files/compress">,
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/files/compress", {
			...options,
			body,
			params: { id },
		});
	}

	extract(
		id: string,
		body: Body<"/api/servers/{id}/files/extract">,
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/files/extract", {
			...options,
			body,
			params: { id },
		});
	}

	/** Make the server download a URL into `path`. */
	pull(id: string, url: string, path: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/files/pull", {
			...options,
			body: { path, url },
			params: { id },
		});
	}

	search(
		id: string,
		query: Query<"/api/servers/{id}/files/search">,
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/files/search", {
			...options,
			params: { id },
			query,
		});
	}

	/**
	 * Upload files into the directory `path`. Takes as long as it needs: pass
	 * `timeoutMs` or `signal` to end it sooner.
	 */
	async upload(
		id: string,
		path: string,
		files: UploadFile[],
		options?: RequestOptions
	) {
		const form = new FormData();
		for (const file of files) {
			const blob =
				file.data instanceof Blob ? file.data : new Blob([file.data]);
			form.append("files", blob, file.name);
		}
		const response = await this.http.send(
			"post",
			"/api/servers/{id}/files/upload",
			{
				...options,
				params: { id },
				query: { path },
				rawBody: form,
				transfer: true,
			}
		);
		return (await response.json()) as ResponseOf<
			Operation<"/api/servers/{id}/files/upload", "post">
		>;
	}

	/**
	 * Download a file. The answer's `body` is a stream; `.bytes()` reads it all.
	 * Reading takes as long as it needs: pass `timeoutMs` to limit the whole
	 * download, or `signal` to end it.
	 */
	download(id: string, path: string, options?: RequestOptions) {
		return this.http.send("get", "/api/servers/{id}/files/download", {
			...options,
			params: { id },
			query: { path },
			transfer: true,
		});
	}
}
