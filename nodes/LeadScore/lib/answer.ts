// Checking Claude's answer. Structured outputs make a malformed answer rare, not impossible: a refusal or the token
// cap can end a response early, and the schema can't express every limit. Anything that isn't exactly the agreed
// shape is an error, never a score.

import type { Usage } from './claude';

export type LeadflowErrorKind = 'response' | 'answer' | 'refusal' | 'cut_off' | 'settings';

export class LeadflowError extends Error {
	readonly kind: LeadflowErrorKind;
	/** Extra context for the n8n error panel, such as the start of the answer. */
	readonly detail: string | undefined;

	constructor(kind: LeadflowErrorKind, message: string, detail?: string) {
		super(message);
		this.name = 'LeadflowError';
		this.kind = kind;
		this.detail = detail;
	}
}

export interface ModelText {
	text: string;
	stopReason: string;
	model: string;
	usage: Usage;
}

export interface ScoreAnswer {
	score: number;
	reasons: string[];
	missingInfo: string[];
}

const MAX_ITEMS = 5;
const MAX_ITEM_LENGTH = 400;

/** Pulls the text, stop reason and usage out of a Messages API response, checking each on the way. */
export function readModelText(response: unknown, maxTokens: number): ModelText {
	if (!isObject(response)) {
		throw new LeadflowError(
			'response',
			'The Messages API returned something that is not a JSON object.',
		);
	}
	const stopReason = typeof response.stop_reason === 'string' ? response.stop_reason : '';
	const usage = readUsage(response.usage);
	const model = typeof response.model === 'string' ? response.model : '';

	if (stopReason === 'refusal') {
		const details = isObject(response.stop_details) ? response.stop_details : {};
		const category = typeof details.category === 'string' ? ` (${details.category})` : '';
		throw new LeadflowError(
			'refusal',
			`Claude declined to answer${category}. Nothing was scored; a person should read this enquiry.`,
		);
	}
	if (stopReason === 'max_tokens') {
		throw new LeadflowError(
			'cut_off',
			`Claude's answer was cut off at the ${maxTokens}-token limit. Raise Max Tokens in the node's options.`,
		);
	}
	if (stopReason !== 'end_turn') {
		throw new LeadflowError(
			'response',
			`Claude stopped for an unexpected reason ("${stopReason || 'none given'}"), so the answer can't be trusted.`,
		);
	}

	// Read blocks by type: thinking blocks can come before the answer.
	const content = Array.isArray(response.content) ? response.content : [];
	const texts = content
		.filter(isObject)
		.filter((block) => block.type === 'text' && typeof block.text === 'string');
	if (texts.length === 0) {
		throw new LeadflowError('answer', "Claude's answer had no text block to read.");
	}
	return { text: texts.map((block) => block.text as string).join(''), stopReason, model, usage };
}

export function parseScoreAnswer(text: string): ScoreAnswer {
	const value = parseJson(text);
	const problem = scoreProblem(value);
	if (problem !== undefined) throw malformed(problem, text);
	const answer = value as { score: number; reasons: string[]; missing_info: string[] };
	return {
		score: answer.score,
		reasons: answer.reasons.map((reason) => reason.trim()),
		missingInfo: answer.missing_info.map((item) => item.trim()),
	};
}

function scoreProblem(value: unknown): string | undefined {
	if (!isObject(value)) return 'the answer is not a JSON object';
	const extra = Object.keys(value).filter(
		(key) => !['score', 'reasons', 'missing_info'].includes(key),
	);
	if (extra.length > 0) return `unexpected field${extra.length > 1 ? 's' : ''} ${extra.join(', ')}`;
	if (!('score' in value)) return 'score is missing';
	if (
		typeof value.score !== 'number' ||
		!Number.isInteger(value.score) ||
		value.score < 0 ||
		value.score > 100
	) {
		return `score must be a whole number from 0 to 100, got ${JSON.stringify(value.score)}`;
	}
	return (
		listProblem(value.reasons, 'reasons', 1) ??
		listProblem(value.missing_info, 'missing_info', 0) ??
		undefined
	);
}

/** A list of short, non-empty strings, between `min` and MAX_ITEMS long. */
export function listProblem(value: unknown, name: string, min: number): string | undefined {
	if (value === undefined) return `${name} is missing`;
	if (!Array.isArray(value)) return `${name} must be a list, got ${JSON.stringify(value)}`;
	if (value.length < min) return `${name} must have at least ${min} item${min === 1 ? '' : 's'}`;
	if (value.length > MAX_ITEMS) return `${name} has ${value.length} items, more than ${MAX_ITEMS}`;
	for (const item of value) {
		if (typeof item !== 'string')
			return `every item in ${name} must be text, got ${JSON.stringify(item)}`;
		if (item.trim() === '') return `${name} has an empty item`;
		if (item.length > MAX_ITEM_LENGTH)
			return `an item in ${name} is longer than ${MAX_ITEM_LENGTH} characters`;
	}
	return undefined;
}

export function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw malformed('it is not valid JSON', text);
	}
}

export function malformed(problem: string, text: string): LeadflowError {
	const start = text.length > 300 ? `${text.slice(0, 300)}...` : text;
	return new LeadflowError(
		'answer',
		`Claude's answer didn't match the expected shape: ${problem}. Nothing was scored.`,
		`Start of the answer: ${start}`,
	);
}

function readUsage(value: unknown): Usage {
	const usage = isObject(value) ? value : {};
	const count = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0);
	return {
		inputTokens: count('input_tokens'),
		outputTokens: count('output_tokens'),
		cacheCreationInputTokens: count('cache_creation_input_tokens'),
		cacheReadInputTokens: count('cache_read_input_tokens'),
	};
}

export function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
