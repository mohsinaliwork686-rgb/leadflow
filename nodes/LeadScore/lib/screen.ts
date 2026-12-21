// Enquiries that aren't worth a model call. Each refusal says which rule fired, so a person can check it.

import { countWords, type Lead } from './lead';

export type RefusalCode = 'empty' | 'too_short' | 'too_long';

export interface Refusal {
	code: RefusalCode;
	detail: string;
}

export interface ScreenOptions {
	/** Fewer words than this and there's nothing to score. */
	minWords: number;
	/** Longer than this many characters and it's not a form enquiry. */
	maxLength: number;
}

export const DEFAULT_SCREEN_OPTIONS: ScreenOptions = {
	minWords: 3,
	maxLength: 8000,
};

/** Returns why the lead isn't worth scoring, or null if it is. */
export function screenLead(
	lead: Lead,
	options: ScreenOptions = DEFAULT_SCREEN_OPTIONS,
): Refusal | null {
	const text = lead.message;
	const words = countWords(text);
	if (words === 0) {
		return { code: 'empty', detail: 'The enquiry has no message to score.' };
	}

	if (text.length > options.maxLength) {
		return {
			code: 'too_long',
			detail: `The message is ${text.length} characters, over the ${options.maxLength} limit for an enquiry.`,
		};
	}

	if (words < options.minWords) {
		return {
			code: 'too_short',
			detail: `The message has ${words} word${words === 1 ? '' : 's'}; at least ${options.minWords} are needed to score it.`,
		};
	}

	return null;
}
