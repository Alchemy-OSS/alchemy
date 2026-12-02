/** "1 backup" or "3 backups": the count with the singular or plural words. */
export function plural(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}
