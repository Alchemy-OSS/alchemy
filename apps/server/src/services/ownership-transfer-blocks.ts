/** Why a server cannot be handed over (`transferBillingDecision`). */
export type TransferBlockReason =
	| "addons"
	| "adopted"
	| "extra_server"
	| "flex"
	| "partner"
	| "payer_bound"
	| "plan_change"
	| "plan_difference"
	| "trial"
	| "unpaid";

/** What the owner reads for each reason. */
export const TRANSFER_BLOCK_MESSAGES: Record<TransferBlockReason, string> = {
	addons:
		"Remove the extra memory, extra servers and Static IP from this server first (the unused part is refunded). The new owner can add them again. A server with extra storage cannot be handed over",
	adopted: "An adopted server cannot be handed over",
	extra_server:
		"An extra server belongs to its main server's plan, so it cannot be handed over on its own",
	flex: "A Flex server is paid by the hour from its owner's credits, so it cannot be handed over",
	partner:
		"This server was sold to a customer of its owner, so it cannot be handed over",
	payer_bound:
		"This server is still linked to the owner's payment account, so it cannot be handed over",
	plan_change:
		"This server's plan is being changed. Hand it over once the change is done",
	plan_difference:
		"The last plan change is still to be invoiced. Hand this server over after its next invoice",
	trial: "A free trial server cannot be handed over",
	unpaid:
		"This server's payment is not settled, so it cannot be handed over until it is paid",
};
