import { describe, expect, it } from 'vitest';

import { LeadflowError, parseScoreAnswer, readModelText } from '../nodes/LeadScore/lib/answer';
import { messageResponse } from './fixtures.mts';

const goodScore = {
	score: 82,
	reasons: ['Budget of $28,000 is over the $15,000 line.'],
	missing_info: [],
};

function scoreFrom(text: string) {
	return parseScoreAnswer(readModelText(messageResponse(text), 2048).text);
}

function errorFrom(fn: () => unknown): LeadflowError {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(LeadflowError);
		return error as LeadflowError;
	}
	throw new Error('expected an error');
}

describe('a good answer', () => {
	it('is read from the text block, after any thinking block', () => {
		const response = messageResponse(JSON.stringify(goodScore), { thinkingFirst: true });
		const reply = readModelText(response, 2048);
		expect(parseScoreAnswer(reply.text)).toEqual({
			score: 82,
			reasons: ['Budget of $28,000 is over the $15,000 line.'],
			missingInfo: [],
		});
		expect(reply.usage).toEqual({
			inputTokens: 900,
			outputTokens: 120,
			cacheCreationInputTokens: 0,
			cacheReadInputTokens: 0,
		});
		expect(reply.model).toBe('claude-haiku-5-5');
	});

	it.each([0, 100])('accepts the edge score %i', (score) => {
		expect(scoreFrom(JSON.stringify({ ...goodScore, score })).score).toBe(score);
	});

	it('trims reasons and missing items', () => {
		const answer = scoreFrom(
			JSON.stringify({ score: 50, reasons: ['  In the area. '], missing_info: [' Budget '] }),
		);
		expect(answer).toEqual({ score: 50, reasons: ['In the area.'], missingInfo: ['Budget'] });
	});
});

describe('a malformed answer is a clear error, not a score', () => {
	it.each([
		['not JSON', 'Score: 82, looks good', 'it is not valid JSON'],
		['a JSON list', '[82]', 'the answer is not a JSON object'],
		['a missing score', JSON.stringify({ reasons: ['x'], missing_info: [] }), 'score is missing'],
		[
			'a score over 100',
			JSON.stringify({ ...goodScore, score: 140 }),
			'score must be a whole number from 0 to 100, got 140',
		],
		['a negative score', JSON.stringify({ ...goodScore, score: -5 }), 'got -5'],
		['a fractional score', JSON.stringify({ ...goodScore, score: 71.5 }), 'got 71.5'],
		['a score as text', JSON.stringify({ ...goodScore, score: '82' }), 'got "82"'],
		[
			'no reasons',
			JSON.stringify({ ...goodScore, reasons: [] }),
			'reasons must have at least 1 item',
		],
		[
			'reasons as text',
			JSON.stringify({ ...goodScore, reasons: 'fits' }),
			'reasons must be a list, got "fits"',
		],
		[
			'an empty reason',
			JSON.stringify({ ...goodScore, reasons: ['  '] }),
			'reasons has an empty item',
		],
		[
			'a reason that is a number',
			JSON.stringify({ ...goodScore, reasons: [7] }),
			'every item in reasons must be text, got 7',
		],
		[
			'six reasons',
			JSON.stringify({ ...goodScore, reasons: ['a', 'b', 'c', 'd', 'e', 'f'] }),
			'reasons has 6 items, more than 5',
		],
		[
			'a missing missing_info',
			JSON.stringify({ score: 50, reasons: ['x'] }),
			'missing_info is missing',
		],
		['an extra field', JSON.stringify({ ...goodScore, band: 'hot' }), 'unexpected field band'],
	])('%s', (_, text, problem) => {
		const error = errorFrom(() => scoreFrom(text));
		expect(error.kind).toBe('answer');
		expect(error.message).toContain(problem);
		expect(error.message).toMatch(
			/^Claude's answer didn't match the expected shape: .*Nothing was scored\.$/,
		);
		expect(error.detail).toContain('Start of the answer:');
	});

	it('shows only the start of a long answer', () => {
		const error = errorFrom(() => scoreFrom('x'.repeat(1000)));
		expect(error.detail).toBe(`Start of the answer: ${'x'.repeat(300)}...`);
	});
});

describe('a response that ended early is an error', () => {
	it('when Claude declined', () => {
		const response = {
			...messageResponse('{}'),
			stop_reason: 'refusal',
			stop_details: { category: 'cyber' },
		};
		const error = errorFrom(() => readModelText(response, 2048));
		expect(error.kind).toBe('refusal');
		expect(error.message).toBe(
			'Claude declined to answer (cyber). Nothing was scored; a person should read this enquiry.',
		);
	});

	it('when the answer hit the token cap', () => {
		const response = { ...messageResponse('{"score": 8'), stop_reason: 'max_tokens' };
		const error = errorFrom(() => readModelText(response, 2048));
		expect(error.kind).toBe('cut_off');
		expect(error.message).toContain('cut off at the 2048-token limit');
	});

	it('when the stop reason is anything else', () => {
		const response = { ...messageResponse('{}'), stop_reason: 'tool_use' };
		expect(errorFrom(() => readModelText(response, 2048)).message).toContain('"tool_use"');
	});

	it('when there is no text block', () => {
		const response = {
			...messageResponse('{}'),
			content: [{ type: 'thinking', thinking: '', signature: 's' }],
		};
		expect(errorFrom(() => readModelText(response, 2048)).message).toBe(
			"Claude's answer had no text block to read.",
		);
	});

	it('when the response is not an object', () => {
		expect(errorFrom(() => readModelText('<html>bad gateway</html>', 2048)).kind).toBe('response');
	});
});
