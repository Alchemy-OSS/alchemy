import type {
	UnpaidInvoiceInput,
	UnpaidInvoicePort,
} from "../../src/billing/account-unpaid";

/** A stored row of the in-memory account "unpaid" flag. */
export interface MemoryUnpaidInvoice extends UnpaidInvoiceInput {
	paidAt: Date | null;
}

/** In-memory `UnpaidInvoicePort` for unit tests (no MongoDB). */
export function memoryUnpaidInvoices(): UnpaidInvoicePort & {
	rows: MemoryUnpaidInvoice[];
} {
	const rows: MemoryUnpaidInvoice[] = [];
	const settle = (match: (row: MemoryUnpaidInvoice) => boolean, now: Date) => {
		let count = 0;
		for (const row of rows) {
			if (row.paidAt === null && match(row)) {
				row.paidAt = now;
				count += 1;
			}
		}
		return Promise.resolve(count);
	};
	return {
		hasOpen: (userId) =>
			Promise.resolve(
				rows.some((row) => row.userId === userId && row.paidAt === null)
			),
		hasOpenPastDue: (subscriptionId) =>
			Promise.resolve(
				rows.some(
					(row) =>
						row.subscriptionId === subscriptionId &&
						row.orderId === null &&
						row.paidAt === null
				)
			),
		open: (input) => {
			const existing = rows.find(
				(row) =>
					row.subscriptionId === input.subscriptionId &&
					row.orderId === input.orderId
			);
			if (existing) {
				Object.assign(existing, input, { paidAt: null });
			} else {
				rows.push({ ...input, paidAt: null });
			}
			return Promise.resolve();
		},
		openPastDue: (userId) =>
			Promise.resolve(
				rows
					.filter(
						(row) =>
							row.userId === userId &&
							row.orderId === null &&
							row.paidAt === null
					)
					.map((row) => row.subscriptionId)
			),
		rows,
		settleOrder: (orderId, now) =>
			settle((row) => row.orderId === orderId, now),
		settlePastDue: (subscriptionId, now) =>
			settle(
				(row) => row.subscriptionId === subscriptionId && row.orderId === null,
				now
			),
	};
}
