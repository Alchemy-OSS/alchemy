"use client";

import { Toaster } from "@alchemy/ui/components/sonner";
import { TooltipProvider } from "@alchemy/ui/components/tooltip";
import { useIsMobile } from "@alchemy/ui/hooks/use-mobile";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { makeQueryClient } from "@/lib/query-client";
import { TOAST_MOBILE_OFFSET, TOAST_OFFSET } from "@/lib/toast-offset";

import { BuildWatcher } from "./build-watcher";
import { ErrorReporter } from "./error-reporter";
import { OfflineWorker } from "./offline-worker";
import { PageResync } from "./page-resync";
import { SiteSkullet } from "./skullet";
import { ConfirmIdentityHost } from "./staff/confirm-identity-host";
import { ThemeProvider } from "./theme-provider";
import { TimeZoneSync } from "./time-zone-sync";

/**
 * Bottom-right on desktop, bottom-center on phones (v3 U4). The upload
 * queue floats bottom-left from md up; below md toasts are lifted above it.
 */
function AppToaster() {
	const isMobile = useIsMobile();
	return (
		<Toaster
			mobileOffset={TOAST_MOBILE_OFFSET}
			offset={TOAST_OFFSET}
			position={isMobile ? "bottom-center" : "bottom-right"}
		/>
	);
}

export default function Providers({ children }: { children: React.ReactNode }) {
	const [queryClient] = useState(makeQueryClient);
	return (
		<ThemeProvider
			attribute="class"
			defaultTheme="system"
			disableTransitionOnChange
			enableSystem
		>
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<SiteSkullet>{children}</SiteSkullet>
					<AppToaster />
					<BuildWatcher />
					<ConfirmIdentityHost />
					<ErrorReporter />
					<OfflineWorker />
					<PageResync />
					<TimeZoneSync />
				</TooltipProvider>
			</QueryClientProvider>
		</ThemeProvider>
	);
}
