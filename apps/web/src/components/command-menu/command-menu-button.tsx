"use client";

import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Search } from "lucide-react";

import { authClient } from "@/lib/auth-client";

import { openCommandMenu } from "./menu-store";
import { COMMAND_MENU_KEYSHORTCUTS } from "./shortcut";
import { ShortcutHint } from "./shortcut-hint";

/**
 * Small search button for the site header: opens the command menu and
 * shows its shortcut. Renders nothing when signed out.
 */
export function CommandMenuButton({ className }: { className?: string }) {
	const { data: session } = authClient.useSession();
	if (!session?.user) {
		return null;
	}
	return (
		<Button
			aria-haspopup="dialog"
			aria-keyshortcuts={COMMAND_MENU_KEYSHORTCUTS}
			className={cn("gap-2 text-muted-foreground", className)}
			onClick={openCommandMenu}
			size="sm"
			type="button"
			variant="outline"
		>
			<Search aria-hidden />
			<span className="hidden lg:inline">Search</span>
			<span className="sr-only lg:hidden">Search and run commands</span>
			<ShortcutHint className="hidden sm:inline-flex" />
		</Button>
	);
}
