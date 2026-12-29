import { isPublicPath } from "../public-files/paths";

/**
 * What FastDL may publish. This is a list of what is allowed, never of what
 * is refused: only these file types, only in these folders, and only when
 * the first bytes are what the name says. Configs, logs, databases,
 * plugins and text files are in no list, so they can never be published.
 */
const FOLDER_TYPES: Record<string, readonly string[]> = {
	maps: ["bsp"],
	materials: ["png", "vmt", "vtf"],
	models: ["ani", "mdl", "phy", "vtx", "vvd"],
	particles: ["pcf"],
	sound: ["mp3", "ogg", "wav"],
};

/** `resource` of the game itself holds the game's own fonts, so only a pack's is published. */
const PACK_FOLDER_TYPES: Record<string, readonly string[]> = {
	...FOLDER_TYPES,
	resource: ["otf", "ttf"],
};

/** Folders in the order they are published: a player needs the map first. */
export const FASTDL_FOLDERS = [
	"maps",
	"materials",
	"models",
	"sound",
	"particles",
	"resource",
] as const;

/** Added to the name of a packed file. */
export const PACKED_SUFFIX = ".bz2";

/** The extension of `name` in lower case, "" without one. */
export function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The file types published from a top folder; null when it is not a download folder. */
export function folderTypes(
	folder: string,
	inPack: boolean
): readonly string[] | null {
	const types = inPack ? PACK_FOLDER_TYPES : FOLDER_TYPES;
	return Object.hasOwn(types, folder) ? (types[folder] ?? null) : null;
}

/** Whether the public store and the public address can hold `name`, packed or not. */
export const isPublishableName = (name: string): boolean =>
	isPublicPath(`${name}${PACKED_SUFFIX}`);

/** Largest material text file. */
const MAX_VMT_BYTES = 256 * 1024;

const ascii = (head: Uint8Array, length: number): string =>
	String.fromCharCode(...head.subarray(0, length));

const firstInt = (head: Uint8Array): number =>
	head.byteLength < 4
		? -1
		: new DataView(head.buffer, head.byteOffset, head.byteLength).getInt32(
				0,
				true
			);

/** MP3 starts with an ID3 tag or with a frame (eleven set bits). */
const isMp3 = (head: Uint8Array): boolean =>
	ascii(head, 3) === "ID3" || (head[0] === 0xff && (head[1] ?? 0) >= 0xe0);

const FONT_MAGIC = new Set(["\0\x01\0\0", "OTTO", "true"]);

/** A material is a short text with a block in it. */
const isMaterialText = (head: Uint8Array, size: number): boolean =>
	size <= MAX_VMT_BYTES && !head.includes(0) && head.includes(0x7b);

const CHECKS: Record<string, (head: Uint8Array, size: number) => boolean> = {
	ani: (head) => ascii(head, 4) === "IDAG",
	bsp: (head) => ascii(head, 4) === "VBSP",
	mdl: (head) => ascii(head, 4) === "IDST",
	mp3: isMp3,
	ogg: (head) => ascii(head, 4) === "OggS",
	otf: (head) => FONT_MAGIC.has(ascii(head, 4)),
	pcf: (head) => ascii(head, 8) === "<!-- dmx",
	phy: (head) => firstInt(head) === 16,
	png: (head) => ascii(head, 4) === "\x89PNG",
	ttf: (head) => FONT_MAGIC.has(ascii(head, 4)),
	vmt: isMaterialText,
	vtf: (head) => ascii(head, 4) === "VTF\0",
	vtx: (head) => firstInt(head) === 7,
	vvd: (head) => ascii(head, 4) === "IDSV",
	wav: (head) => ascii(head, 4) === "RIFF",
};

/**
 * Whether the first bytes of a file are those of its type. A log or a
 * config renamed to `.bsp` is refused here. `head` is the first chunk of
 * the file, `size` the size of all of it.
 */
export function contentMatches(
	name: string,
	head: Uint8Array,
	size: number
): boolean {
	const type = extensionOf(name);
	return Object.hasOwn(CHECKS, type)
		? (CHECKS[type]?.(head, size) ?? false)
		: false;
}
