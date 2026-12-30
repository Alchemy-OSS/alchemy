import { describe, expect, test } from "bun:test";

import { deleteInGroups } from "./delete-groups";

const paths = ["a", "b", "c", "d", "e"];

describe("deleteInGroups", () => {
	test("sends groups in order, the last one smaller", async () => {
		const groups: string[][] = [];
		const result = await deleteInGroups(
			paths,
			(group) => {
				groups.push(group);
				return Promise.resolve();
			},
			2
		);
		expect(groups).toEqual([["a", "b"], ["c", "d"], ["e"]]);
		expect(result).toEqual({ done: paths, error: null, left: [] });
	});

	test("stops at a group that fails and tells what is left", async () => {
		const failure = new Error("offline");
		let calls = 0;
		const result = await deleteInGroups(
			paths,
			() => {
				calls += 1;
				return calls === 2 ? Promise.reject(failure) : Promise.resolve();
			},
			2
		);
		expect(calls).toBe(2);
		expect(result).toEqual({
			done: ["a", "b"],
			error: failure,
			left: ["c", "d", "e"],
		});
	});

	test("up to 1000 paths go in one request", async () => {
		const many = Array.from({ length: 1001 }, (_, index) => `${index}.txt`);
		const sizes: number[] = [];
		await deleteInGroups(many, (group) => {
			sizes.push(group.length);
			return Promise.resolve();
		});
		expect(sizes).toEqual([1000, 1]);
	});
});
