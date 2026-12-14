"use client";

import { useCallback, useMemo } from "react";

import {
	type BackupSort,
	type BackupSortKey,
	backupSortParam,
	DEFAULT_BACKUP_SORT,
	nextBackupSort,
	parseBackupSort,
} from "@/lib/panel/backups-pro";
import { useUrlParam } from "@/lib/use-url-param";

const DEFAULT_PARAM = backupSortParam(DEFAULT_BACKUP_SORT);

function readSort(raw: string | null): string {
	return backupSortParam(parseBackupSort(raw));
}

/**
 * The backups list's sort, kept in the address (`?sort=size-desc`) so a
 * reload, Back and Forward come back to the same order. Clicking a column
 * sorts by it, or flips it when it already sorts.
 */
export function useBackupSort(): readonly [
	BackupSort,
	(key: BackupSortKey) => void,
] {
	const [param, setParam] = useUrlParam("sort", readSort, DEFAULT_PARAM);
	const sort = useMemo(() => parseBackupSort(param), [param]);
	const onSort = useCallback(
		(key: BackupSortKey) =>
			setParam(backupSortParam(nextBackupSort(sort, key))),
		[setParam, sort]
	);
	return [sort, onSort] as const;
}
