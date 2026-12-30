import { z } from "zod";

import { FileListResponseSchema } from "./api";
import {
	FileContentResponseSchema,
	WriteFileInputSchema,
	WriteFileResponseSchema,
} from "./file-write";
import {
	LongTasksQuerySchema,
	LongTasksResponseSchema,
} from "./long-tasks-dto";
import {
	type ApiRoute,
	Ok,
	PathQuery,
	route,
	SERVER_PATH as S,
} from "./openapi-route";
import { FolderQuerySchema } from "./route-queries";
import { SftpServerInfoDtoSchema } from "./sftp";

/** File manager routes and the SFTP details of a server, in table order. */
export const FILE_ROUTES: readonly ApiRoute[] = [
	route({
		access: "member",
		agent: {
			deny: "Follows a request that answered 202 to the panel; an agent's own request answers with the result.",
		},
		auth: "user",
		method: "GET",
		path: `${S}/tasks`,
		query: LongTasksQuerySchema,
		response: LongTasksResponseSchema,
		since: "v7",
		summary: "Long jobs that run or just ended",
		tag: "Files",
	}),
	route({
		access: "files.read",
		auth: "user",
		method: "GET",
		path: `${S}/files`,
		query: FolderQuerySchema,
		response: FileListResponseSchema,
		since: "v1",
		summary: "List a directory",
		tag: "Files",
	}),
	route({
		access: "files.read",
		auth: "user",
		method: "GET",
		path: `${S}/files/content`,
		query: PathQuery,
		response: FileContentResponseSchema,
		since: "v1",
		summary: "Read a text file",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: WriteFileInputSchema,
		method: "PUT",
		path: `${S}/files/content`,
		response: WriteFileResponseSchema,
		since: "v1",
		summary: "Write a text file",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: PathQuery,
		method: "POST",
		path: `${S}/files/mkdir`,
		response: Ok,
		since: "v1",
		summary: "Create a directory",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: z.object({ from: z.string(), to: z.string() }),
		method: "POST",
		path: `${S}/files/rename`,
		response: Ok,
		since: "v1",
		summary: "Rename or move",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: z.object({ from: z.string(), to: z.string() }),
		method: "POST",
		path: `${S}/files/copy`,
		response: Ok,
		since: "v1",
		summary: "Copy",
		tag: "Files",
	}),
	route({
		access: "files.write",
		agent: { destructive: true },
		auth: "user",
		body: z.object({ paths: z.array(z.string()).min(1) }),
		method: "POST",
		path: `${S}/files/delete`,
		response: Ok,
		since: "v1",
		summary: "Delete",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: z.object({ mode: z.string(), path: z.string() }),
		method: "POST",
		path: `${S}/files/chmod`,
		response: Ok,
		since: "v1",
		summary: "Change mode",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: z.object({
			destination: z.string(),
			paths: z.array(z.string()).min(1),
		}),
		method: "POST",
		path: `${S}/files/compress`,
		response: Ok,
		since: "v1",
		summary: "Compress into an archive",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		body: z.object({ destination: z.string(), path: z.string() }),
		method: "POST",
		path: `${S}/files/extract`,
		response: Ok,
		since: "v1",
		summary: "Extract an archive",
		tag: "Files",
	}),
	route({
		access: "files.write",
		auth: "user",
		// Real examples, so the reference and its playground never show a
		// made-up address such as example.com.
		body: z.object({
			path: z.string().meta({
				description: "File to write, or a folder to save the file in.",
				examples: ["plugins"],
			}),
			url: z
				.string()
				.url()
				.meta({
					examples: [
						"https://github.com/EssentialsX/Essentials/releases/download/2.21.0/EssentialsX-2.21.0.jar",
					],
				}),
		}),
		method: "POST",
		path: `${S}/files/pull`,
		response: Ok,
		since: "v1",
		summary: "Download a URL onto the server",
		tag: "Files",
	}),
	route({
		access: "files.write",
		agent: {
			deny: "A multipart upload of raw files; agents use write_file for text or pull_file_from_url for a link.",
		},
		auth: "user",
		method: "POST",
		path: `${S}/files/upload`,
		query: FolderQuerySchema,
		response: z.object({ ok: z.literal(true), uploaded: z.array(z.string()) }),
		responseKind: "multipart",
		since: "v1",
		summary: "Upload files (multipart field `files`)",
		tag: "Files",
	}),
	route({
		access: "files.read",
		agent: {
			deny: "Answers with raw file bytes; agents use read_file for text files.",
		},
		auth: "user",
		method: "GET",
		path: `${S}/files/download`,
		query: PathQuery,
		responseKind: "file",
		since: "v1",
		summary: "Download a file",
		tag: "Files",
	}),
	route({
		access: "files.read",
		auth: "user",
		method: "GET",
		path: `${S}/sftp`,
		response: SftpServerInfoDtoSchema,
		since: "v4",
		summary: "SFTP connection details",
		tag: "Files",
	}),
];
