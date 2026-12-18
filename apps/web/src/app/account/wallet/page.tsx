import { isReleased } from "@alchemy/shared/release";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { WalletView } from "./wallet-view";

export const metadata: Metadata = { title: "Credits" };

/**
 * Account > Credits: the credits wallet. Not found until paying with
 * credits is released (`PAY_WITH_STATUS` in `@alchemy/shared/addon-catalog`),
 * like the API's wallet routes.
 */
export default function WalletPage() {
	if (!isReleased("credits")) {
		notFound();
	}
	return <WalletView />;
}
