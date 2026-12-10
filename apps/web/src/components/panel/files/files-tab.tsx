"use client";

import { Suspense } from "react";
import { SkeletonBox } from "skullet/react";

import { AgentGate } from "../state-screens";
import { FileManager } from "./file-manager";

export function FilesTab() {
	return (
		<AgentGate>
			<Suspense fallback={<SkeletonBox height="24rem" width="100%" />}>
				<FileManager />
			</Suspense>
		</AgentGate>
	);
}
