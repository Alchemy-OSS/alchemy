/** MongoDB's code for a write refused by a unique index. */
const DUPLICATE_KEY = 11_000;

/** Whether a write failed on a unique index (another writer got there first). */
export function isDuplicateKeyError(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === DUPLICATE_KEY;
}
