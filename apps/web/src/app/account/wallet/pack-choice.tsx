"use client";

import type { CreditPackDto } from "@alchemy/shared/credits-top-up";
import { Label } from "@alchemy/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@alchemy/ui/components/radio-group";
import { useCallback, useId } from "react";

import { packText } from "./top-up-text";

/** One credit pack out of the packs on sale. */
export function PackChoice({
	label,
	onChange,
	packs,
	value,
}: {
	label: string;
	onChange: (packId: string) => void;
	packs: readonly CreditPackDto[];
	value: string;
}) {
	const id = useId();
	const onValueChange = useCallback(
		(next: unknown) => {
			if (typeof next === "string") {
				onChange(next);
			}
		},
		[onChange]
	);
	return (
		<RadioGroup
			aria-label={label}
			onValueChange={onValueChange}
			value={value}
		>
			{packs.map((pack) => (
				<div className="flex items-center gap-3" key={pack.id}>
					<RadioGroupItem id={`${id}-${pack.id}`} value={pack.id} />
					<Label
						className="flex-1 py-1.5 font-normal tabular-nums"
						htmlFor={`${id}-${pack.id}`}
					>
						{packText(pack)}
					</Label>
				</div>
			))}
		</RadioGroup>
	);
}
