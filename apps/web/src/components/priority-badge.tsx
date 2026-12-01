import { PRIORITY_MARK } from "@alchemy/shared/priority-support";
import { Badge } from "@alchemy/ui/components/badge";

/** The "Priority" mark of an account with priority support (add-ons wave). */
export function PriorityBadge() {
	return (
		<Badge className="ml-1.5 align-middle" variant="secondary">
			{PRIORITY_MARK}
		</Badge>
	);
}
