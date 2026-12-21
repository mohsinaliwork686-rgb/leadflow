// Enquiries that aren't worth a model call: empty ones and spam. Each refusal says which rule fired,
// so a person can check it.

import { countWords, type Lead } from './lead';

export type RefusalCode = 'empty' | 'too_short' | 'too_long' | 'spam';

export interface Refusal {
	code: RefusalCode;
	detail: string;
}

export interface ScreenOptions {
	/** Fewer words than this and there's nothing to score. */
	minWords: number;
	/** Longer than this many characters and it's not a form enquiry. */
	maxLength: number;
	useBuiltInSpamPhrases: boolean;
	extraSpamPhrases: string[];
}

export const DEFAULT_SCREEN_OPTIONS: ScreenOptions = {
	minWords: 3,
	maxLength: 8000,
	useBuiltInSpamPhrases: true,
	extraSpamPhrases: [],
};

/**
 * Phrases that turn up in pitches sent to every contact form, and almost never in a real enquiry. A business that
 * sells these things (an SEO agency, say) turns the built-in list off.
 */
export const BUILT_IN_SPAM_PHRASES: readonly string[] = [
	'backlinks',
	'bitcoin investment',
	'cialis',
	'crypto investment',
	'dear webmaster',
	'dear website owner',
	'first page of google',
	'forex trading',
	'guest post',
	'increase your website traffic',
	'link building',
	'online casino',
	'payday loan',
	'rank your website',
	'this is not spam',
	'viagra',
	'we noticed your website',
];

const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;

/** Returns why the lead isn't worth scoring, or null if it is. */
export function screenLead(
	lead: Lead,
	options: ScreenOptions = DEFAULT_SCREEN_OPTIONS,
): Refusal | null {
	if (lead.honeypot !== '') {
		return {
			code: 'spam',
			detail: 'The hidden form field was filled in. People never see it; bots fill in every field.',
		};
	}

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

	const links = text.match(LINK) ?? [];
	if (links.length >= 3) {
		return { code: 'spam', detail: `The message has ${links.length} links.` };
	}
	if (links.length > 0 && countWords(text.replace(LINK, ' ')) < options.minWords) {
		return { code: 'spam', detail: 'The message is a link with hardly any words.' };
	}

	const phrase = findSpamPhrase(text, options);
	if (phrase !== undefined) {
		return {
			code: 'spam',
			detail: `The message contains "${phrase}", a phrase from mass-mailed pitches.`,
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

function findSpamPhrase(text: string, options: ScreenOptions): string | undefined {
	const haystack = normalise(text);
	const phrases = [
		...(options.useBuiltInSpamPhrases ? BUILT_IN_SPAM_PHRASES : []),
		...options.extraSpamPhrases,
	];
	for (const phrase of phrases) {
		const needle = normalise(phrase);
		if (needle !== '' && ` ${haystack} `.includes(` ${needle} `)) return phrase.trim();
	}
	return undefined;
}

/** Lower case, letters and digits only, single spaces: "Dear  Website-Owner," -> "dear website owner". */
function normalise(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

/** "a, b ,c" or one per line -> ["a", "b", "c"]. */
export function parsePhraseList(value: string): string[] {
	return value
		.split(/[,\n]/)
		.map((phrase) => phrase.trim())
		.filter((phrase) => phrase !== '');
}
