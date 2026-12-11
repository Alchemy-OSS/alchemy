"use client";

import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Gift } from "lucide-react";
import Link from "next/link";

import { useComplimentaryOptions } from "@/lib/admin-servers";
import { routes } from "@/lib/routes";

/**
 * The way to the complimentary server form: operators only, and only once
 * a cloud is set up for it (nothing shows otherwise).
 */
export function ComplimentaryServerLink({
	className,
	size = "sm",
	variant = "outline",
}: {
	className?: string;
	size?: "default" | "sm";
	variant?: "default" | "outline" | "ghost";
}) {
	const { offered } = useComplimentaryOptions();
	if (!offered) {
		return null;
	}
	return (
		<Link
			className={cn(buttonVariants({ size, variant }), className)}
			href={routes.adminServers}
		>
			<Gift /> Complimentary server
		</Link>
	);
}
