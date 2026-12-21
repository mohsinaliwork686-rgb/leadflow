// A lead as the node sees it: every field is a string, trimmed, never undefined.

export interface Lead {
	name: string;
	email: string;
	company: string;
	phone: string;
	message: string;
	source: string;
	/** A form field people can't see. Bots fill it in; people leave it empty. */
	honeypot: string;
}

export type LeadInput = Partial<Record<keyof Lead, unknown>>;

/** Turns whatever a form or an expression gave us into plain text. */
export function cleanText(value: unknown): string {
	if (value === undefined || value === null) return '';
	if (typeof value === 'string') return value.replace(/\r\n?/g, '\n').trim();
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return '';
}

export function toLead(input: LeadInput): Lead {
	return {
		name: cleanText(input.name),
		email: cleanText(input.email),
		company: cleanText(input.company),
		phone: cleanText(input.phone),
		message: cleanText(input.message),
		source: cleanText(input.source),
		honeypot: cleanText(input.honeypot),
	};
}

/** Words with at least one letter or digit, so "..." and "!!!" count as nothing. */
export function countWords(text: string): number {
	return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}
