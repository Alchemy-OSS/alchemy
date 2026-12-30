import type { GameServerDto } from "@alchemy/shared/api";

/**
 * A server as a member may see it. What identifies the owner's purchase is
 * the owner's: the subscription and its dates, and a partner's own id of the
 * server. `billing.mode` stays: the panel needs it, and it names nobody.
 */
export function withoutOwnerBilling(dto: GameServerDto): GameServerDto {
	const { billing, externalRef: _hidden, ...rest } = dto;
	return {
		...rest,
		billing: {
			currentPeriodEnd: null,
			mode: billing.mode,
			subscriptionId: null,
		},
	};
}
