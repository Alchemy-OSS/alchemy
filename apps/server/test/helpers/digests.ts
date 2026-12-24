/** The version of a pinned image, whole: a shorter or missing one stays. */
const DIGEST = /sha256:[0-9a-f]{64}/g;

/**
 * The value with every pinned image version as "sha256:pinned". The weekly
 * image update (#121) changes the versions, and a snapshot must not break on it.
 */
export function maskDigests<T>(value: T): T;
export function maskDigests(value: unknown): unknown {
	if (typeof value === "string") {
		return value.replace(DIGEST, "sha256:pinned");
	}
	if (Array.isArray(value)) {
		return value.map((entry) => maskDigests(entry));
	}
	if (value && Object.getPrototypeOf(value) === Object.prototype) {
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [key, maskDigests(entry)])
		);
	}
	return value;
}
