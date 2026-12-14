/**
 * Small wording helpers for sentences built around a value, so a message
 * reads "an email channel", "an 80 GB volume" and "an ARK server", never
 * "a email channel" or "a 80 GB volume".
 */

/** Words that start with a vowel letter but a consonant sound ("a unique", "a one-off"). */
const CONSONANT_SOUND = /^(?:uni|use|usu|ura|uro|uti|eu|ewe|one\b|once\b)/i;
/** Words that start with a silent h ("an hour"). */
const SILENT_H = /^(?:hour|honest|honou?r|heir)/i;
const LEADING_NUMBER = /^[\d,]+/;
const ELEVEN_OR_EIGHTEEN = /^1[18]/;
const STARTS_WITH_DIGIT = /^\d/;
const STARTS_WITH_VOWEL = /^[aeiou]/i;

/** True when a number is read with a vowel sound first: 8, 80, 800, 11, 18, 11,000, 18,500. */
function numberStartsWithVowel(text: string): boolean {
	const digits = (text.match(LEADING_NUMBER)?.[0] ?? "").replaceAll(",", "");
	if (digits.startsWith("8")) {
		return true;
	}
	// "eleven", "eighteen", "eleven thousand", "eighteen million": 2, 5, 8... digits.
	return ELEVEN_OR_EIGHTEEN.test(digits) && digits.length % 3 === 2;
}

/** "a" or "an" for `text`, as it is read out (numbers too; acronyms read as letters are not handled). */
export function indefiniteArticle(text: string): "a" | "an" {
	const word = text.trim();
	if (STARTS_WITH_DIGIT.test(word)) {
		return numberStartsWithVowel(word) ? "an" : "a";
	}
	if (SILENT_H.test(word)) {
		return "an";
	}
	if (STARTS_WITH_VOWEL.test(word) && !CONSONANT_SOUND.test(word)) {
		return "an";
	}
	return "a";
}

/** `text` with its article in front: "an email", "a Discord", "an 80". */
export function withArticle(text: string | number): string {
	const value = String(text);
	return `${indefiniteArticle(value)} ${value}`;
}

/** "a email" as stored by older activity entries (notification channels). */
const LEGACY_A_EMAIL = /\b([Aa]) email\b/g;

/**
 * An activity message as shown: entries written before the article fix
 * said "Added a email notification channel"; they read "an email" now.
 */
export function activityMessageText(message: string): string {
	return message.replace(LEGACY_A_EMAIL, (_match, a: string) => `${a}n email`);
}
