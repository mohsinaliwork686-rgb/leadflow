import { describe, expect, it } from 'vitest';

import { countWords, toLead } from '../nodes/LeadScore/lib/lead';
import { DEFAULT_SCREEN_OPTIONS, parsePhraseList, screenLead } from '../nodes/LeadScore/lib/screen';

const lead = (message: string, extra: Record<string, unknown> = {}) =>
	toLead({ name: 'Avery Example', email: 'avery@example.com', message, ...extra });

describe('toLead', () => {
	it('trims text, turns numbers into text and drops objects', () => {
		const result = toLead({
			name: '  Avery  ',
			phone: 5550123,
			company: { nested: true },
			message: 'a\r\nb',
		});
		expect(result).toEqual({
			name: 'Avery',
			email: '',
			company: '',
			phone: '5550123',
			message: 'a\nb',
			source: '',
			honeypot: '',
		});
	});

	it('counts only words with a letter or digit', () => {
		expect(countWords('  ... !!! -- ')).toBe(0);
		expect(countWords('Hi there, 2 rooms!')).toBe(4);
	});
});

describe('screenLead refuses', () => {
	it.each([
		['an empty message', ''],
		['whitespace', '   \n\t '],
		['punctuation only', '?!...'],
	])('%s as empty', (_, message) => {
		expect(screenLead(lead(message))?.code).toBe('empty');
	});

	it('fewer than three words as too short', () => {
		expect(screenLead(lead('hi there'))).toEqual({
			code: 'too_short',
			detail: 'The message has 2 words; at least 3 are needed to score it.',
		});
	});

	it('a filled-in honeypot as spam, before anything else', () => {
		const refusal = screenLead(
			lead('We would like a 4m garden office this spring.', { honeypot: 'x' }),
		);
		expect(refusal?.code).toBe('spam');
		expect(refusal?.detail).toMatch(/hidden form field/);
	});

	it('three or more links as spam', () => {
		const message =
			'Great offers at https://spam.example.net/a and https://spam.example.net/b plus www.spam.example.net/c';
		expect(screenLead(lead(message))).toEqual({ code: 'spam', detail: 'The message has 3 links.' });
	});

	it('a link with hardly any words as spam', () => {
		expect(screenLead(lead('see https://spam.example.net/landing'))?.detail).toBe(
			'The message is a link with hardly any words.',
		);
	});

	it.each([
		['Dear Website-Owner, we can get you onto the FIRST PAGE of Google.', 'dear website owner'],
		['Cheap backlinks for your site, 500 for $5.', 'backlinks'],
		['We offer guest-post placements on high authority blogs.', 'guest post'],
	])('a mass-mailed pitch as spam: %s', (message, phrase) => {
		expect(screenLead(lead(message))?.detail).toBe(
			`The message contains "${phrase}", a phrase from mass-mailed pitches.`,
		);
	});

	it("the business's own phrases as spam", () => {
		const options = {
			...DEFAULT_SCREEN_OPTIONS,
			extraSpamPhrases: parsePhraseList('sponsored post, free trial'),
		};
		expect(screenLead(lead('Can we write a sponsored post for your blog?'), options)?.code).toBe(
			'spam',
		);
	});

	it('a message over the length limit as too long', () => {
		const refusal = screenLead(lead('word '.repeat(2000)));
		expect(refusal?.code).toBe('too_long');
		expect(refusal?.detail).toBe(
			'The message is 9999 characters, over the 8000 limit for an enquiry.',
		);
	});
});

describe('screenLead stays quiet', () => {
	it.each([
		'Looking for a 3x4m garden office in Asheville, budget around $20k, ideally by April.',
		'Our plans are at https://plans.example.com/garden-room.pdf if that helps you quote.',
		'I run an SEO business from home and need a quiet garden office for it.',
		'Do you build on sloped gardens? We are in Weaverville and want to start in May.',
		'Price list please',
	])('on a real enquiry: %s', (message) => {
		expect(screenLead(lead(message))).toBeNull();
	});

	it('on a built-in phrase when the business turns the list off', () => {
		const options = { ...DEFAULT_SCREEN_OPTIONS, useBuiltInSpamPhrases: false };
		expect(
			screenLead(lead('We sell link building and want an office for the team.'), options),
		).toBeNull();
	});

	it('on a phrase that only appears inside another word', () => {
		const options = { ...DEFAULT_SCREEN_OPTIONS, extraSpamPhrases: ['ads'] };
		expect(
			screenLead(lead('Our roads are narrow, can a lorry reach the garden?'), options),
		).toBeNull();
	});
});

describe('parsePhraseList', () => {
	it('splits on commas and new lines and drops blanks', () => {
		expect(parsePhraseList(' free trial,\nsponsored post ,, \n')).toEqual([
			'free trial',
			'sponsored post',
		]);
	});
});
