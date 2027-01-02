import { useIsMobile } from "@alchemy/ui/hooks/use-mobile";
import {
	createContext,
	useCallback,
	useState,
	useSyncExternalStore,
} from "react";

/** Whether the root around a popup is the phone's drawer. Its content asks this. */
export const PhoneShape = createContext(false);

interface OpenProps<Details> {
	defaultOpen?: boolean;
	onOpenChange?: (open: boolean, details: Details) => void;
	open?: boolean;
}

const never = () => () => undefined;

/** False while the page from the server is taken over, true ever after. */
const useHydrated = () =>
	useSyncExternalStore(
		never,
		() => true,
		() => false
	);

/**
 * The shape of a dialog, alert dialog or bottom sheet: a drawer on a phone.
 * The two shapes have different roots, so a change between them builds the
 * content anew. An open one therefore keeps its shape when the window crosses
 * the phone's width, with all that was typed, and the next visit takes the new
 * one.
 */
export function usePhoneShape<Details extends { isCanceled: boolean }>({
	defaultOpen = false,
	onOpenChange,
	open,
}: OpenProps<Details>) {
	const phone = useIsMobile();
	const hydrated = useHydrated();
	const [openItself, setOpenItself] = useState(defaultOpen);
	const [kept, setKept] = useState({ hydrated, phone });
	// The server does not know the width, so the first answer is no change.
	const keeps = (open ?? openItself) && kept.hydrated;
	const shape = keeps ? kept.phone : phone;
	if (shape !== kept.phone || hydrated !== kept.hydrated) {
		setKept({ hydrated, phone: shape });
	}

	const onChange = useCallback(
		(next: boolean, details: Details) => {
			onOpenChange?.(next, details);
			if (!details.isCanceled) {
				setOpenItself(next);
			}
		},
		[onOpenChange]
	);
	return { onOpenChange: onChange, phone: shape };
}
