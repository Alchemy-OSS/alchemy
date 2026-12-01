/**
 * Turns the zod schema of a route's query or body into zod source text for
 * `src/generated/tools.ts`, by way of JSON Schema. The published MCP package
 * then needs no `@alchemy/shared`, and the generated file reads like code a
 * person wrote. Fields agents are never offered (`OMITTED_INPUT_FIELDS`)
 * are left out here.
 */
import { OMITTED_INPUT_FIELDS } from "@alchemy/shared/agent-routes";
import { z } from "zod";

export type Json = Record<string, unknown>;

const SAFE_INTEGER = Number.MAX_SAFE_INTEGER;

function inputJsonSchema(schema: z.ZodType): Json {
	const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
		io: "input",
		unrepresentable: "any",
	}) as Json;
	return rest;
}

/** The JSON Schema an agent fills in: the input side, without omitted fields. */
export function agentInputSchema(schema: z.ZodType): Json {
	const json = inputJsonSchema(schema);
	const properties = { ...((json.properties ?? {}) as Json) };
	for (const name of Object.keys(OMITTED_INPUT_FIELDS)) {
		delete properties[name];
	}
	const required = ((json.required as string[] | undefined) ?? []).filter(
		(name) => !(name in OMITTED_INPUT_FIELDS)
	);
	return { ...json, properties, required };
}

export function literal(value: unknown): string {
	return JSON.stringify(value);
}

function bounds(schema: Json, low: string, high: string): string {
	let out = "";
	const min = schema[low];
	const max = schema[high];
	if (typeof min === "number" && Math.abs(min) < SAFE_INTEGER) {
		out += `.min(${min})`;
	}
	if (typeof max === "number" && Math.abs(max) < SAFE_INTEGER) {
		out += `.max(${max})`;
	}
	return out;
}

function stringSource(schema: Json): string {
	let base = "z.string()";
	if (schema.format === "uri") {
		base = "z.url()";
	} else if (schema.format === "email") {
		base = "z.email()";
	}
	let out = base + bounds(schema, "minLength", "maxLength");
	if (typeof schema.pattern === "string" && base === "z.string()") {
		out += `.regex(new RegExp(${literal(schema.pattern)}))`;
	}
	return out;
}

function numberSource(schema: Json, integer: boolean): string {
	let out = integer ? "z.number().int()" : "z.number()";
	out += bounds(schema, "minimum", "maximum");
	if (typeof schema.exclusiveMinimum === "number") {
		out += `.gt(${schema.exclusiveMinimum})`;
	}
	if (typeof schema.exclusiveMaximum === "number") {
		out += `.lt(${schema.exclusiveMaximum})`;
	}
	return out;
}

function objectSource(schema: Json, indent: string): string {
	const properties = (schema.properties ?? {}) as Record<string, Json>;
	const names = Object.keys(properties).sort();
	if (names.length === 0) {
		const extra = schema.additionalProperties;
		const value =
			typeof extra === "object" && extra !== null
				? typeSource(extra as Json, indent)
				: "z.unknown()";
		return `z.record(z.string(), ${value})`;
	}
	const required = new Set((schema.required as string[] | undefined) ?? []);
	const inner = `${indent}\t`;
	const lines = names.map(
		(name) =>
			`${inner}${literal(name)}: ${fieldSource(properties[name] ?? {}, required.has(name), inner)},`
	);
	return `z.object({\n${lines.join("\n")}\n${indent}})`;
}

function unionSource(members: Json[], indent: string): string {
	const nonNull = members.filter((member) => member.type !== "null");
	const nullable = nonNull.length < members.length;
	let inner = "z.unknown()";
	if (nonNull.length === 1) {
		inner = typeSource(nonNull[0] ?? {}, indent);
	} else if (nonNull.length > 1) {
		inner = `z.union([${nonNull.map((member) => typeSource(member, indent)).join(", ")}])`;
	}
	return nullable ? `${inner}.nullable()` : inner;
}

/** The zod expression of a JSON Schema, without optional or description. */
function typeSource(schema: Json, indent: string): string {
	if (schema.const !== undefined) {
		return `z.literal(${literal(schema.const)})`;
	}
	if (Array.isArray(schema.enum)) {
		const values = schema.enum as unknown[];
		return values.every((value) => typeof value === "string")
			? `z.enum(${literal(values)})`
			: `z.union([${values.map((value) => `z.literal(${literal(value)})`).join(", ")}])`;
	}
	const union = (schema.anyOf ?? schema.oneOf) as Json[] | undefined;
	if (Array.isArray(union)) {
		return unionSource(union, indent);
	}
	let { type } = schema;
	let nullable = false;
	if (Array.isArray(type)) {
		nullable = type.includes("null");
		const rest = type.filter((item) => item !== "null");
		type = rest.length === 1 ? rest[0] : undefined;
	}
	let out: string;
	switch (type) {
		case "string":
			out = stringSource(schema);
			break;
		case "integer":
			out = numberSource(schema, true);
			break;
		case "number":
			out = numberSource(schema, false);
			break;
		case "boolean":
			out = "z.boolean()";
			break;
		case "null":
			out = "z.null()";
			break;
		case "array":
			out = `z.array(${typeSource((schema.items ?? {}) as Json, indent)})${bounds(schema, "minItems", "maxItems")}`;
			break;
		case "object":
			out = objectSource(schema, indent);
			break;
		default:
			out = "z.unknown()";
	}
	return nullable ? `${out}.nullable()` : out;
}

/** A field: its type, `.optional()` unless required, and its description. */
export function fieldSource(
	schema: Json,
	required: boolean,
	indent: string
): string {
	let out = typeSource(schema, indent);
	const words: string[] = [];
	if (typeof schema.description === "string") {
		words.push(schema.description.trim());
	}
	if (schema.default !== undefined) {
		// The API fills in its own default; the tool sends nothing.
		words.push(`Default ${literal(schema.default)}.`);
	}
	if (!required || schema.default !== undefined) {
		out += ".optional()";
	}
	if (words.length > 0) {
		out += `.describe(${literal(words.join(" "))})`;
	}
	return out;
}
