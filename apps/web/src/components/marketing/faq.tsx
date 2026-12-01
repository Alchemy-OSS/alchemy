import { BouncyAccordion } from "@alchemy/ui/components/bouncy-accordion";

export interface FaqItem {
	answer: React.ReactNode;
	question: string;
}

/**
 * Questions as a bouncy accordion, one answer open at a time. The answers
 * stay in the page while closed, so the FAQ JSON-LD next to it still matches
 * what is on the page.
 */
export function Faq({ items }: { items: FaqItem[] }) {
	return (
		<BouncyAccordion
			classNames={{
				description: "max-w-3xl leading-relaxed",
				title: "whitespace-normal text-[15px]",
				trigger: "gap-6 py-4",
			}}
			items={items.map((item) => ({
				description: item.answer,
				id: item.question,
				title: item.question,
			}))}
		/>
	);
}
