// The eval's arithmetic, kept apart from the network so it can be tested on recorded results.

export type Label = 'hot' | 'warm' | 'cold' | 'refuse';
export type Outcome = Label | 'error';

export interface Usage {
	inputTokens: number;
	outputTokens: number;
	cacheCreationInputTokens: number;
	cacheReadInputTokens: number;
}

export interface LeadResult {
	id: string;
	label: Label;
	outcome: Outcome;
	score?: number;
	reasons?: string[];
	missingInfo?: string[];
	refusal?: { code: string; detail: string };
	error?: string;
	usage?: Usage;
	costUsd?: number;
	durationMs?: number;
	/** Calls made for this lead, retries included. */
	calls: number;
}

/** US dollars per million tokens. */
export interface Prices {
	model: string;
	input: number;
	output: number;
	cacheWrite: number;
	cacheRead: number;
	source: string;
	checked: string;
}

/**
 * Claude Haiku 5.5, for prompts up to 100,000 tokens (every prompt here is far below that). The 5-minute cache write
 * price is used; the node doesn't ask for caching, so cache tokens should be zero.
 */
export const HAIKU_5_5_PRICES: Prices = {
	model: 'claude-haiku-5-5',
	input: 0.1,
	output: 0.5,
	cacheWrite: 0.125,
	cacheRead: 0.01,
	source: 'https://platform.claude.com/docs/en/about-claude/pricing',
	checked: '2026-12-20',
};

export function costUsd(usage: Usage, prices: Prices): number {
	return (
		(usage.inputTokens * prices.input +
			usage.outputTokens * prices.output +
			usage.cacheCreationInputTokens * prices.cacheWrite +
			usage.cacheReadInputTokens * prices.cacheRead) /
		1_000_000
	);
}

/**
 * The most one call can cost. A token is at least one byte of text, so the prompt's UTF-8 bytes bound its tokens;
 * `overheadTokens` covers what the API adds around it (the schema, message framing). Output, thinking included, can't
 * pass max_tokens.
 */
export function maxCallCostUsd(
	promptBytes: number,
	maxTokens: number,
	prices: Prices,
	overheadTokens = 2000,
): number {
	return ((promptBytes + overheadTokens) * prices.input + maxTokens * prices.output) / 1_000_000;
}

/** Nearest-rank percentile of a list of numbers; undefined for an empty list. */
export function percentile(values: number[], p: number): number | undefined {
	if (values.length === 0) return undefined;
	const sorted = [...values].sort((a, b) => a - b);
	const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
	return sorted[rank - 1];
}

const LABELS: Label[] = ['hot', 'warm', 'cold', 'refuse'];
const OUTCOMES: Outcome[] = ['hot', 'warm', 'cold', 'refuse', 'error'];

export interface Summary {
	leads: number;
	agreed: number;
	agreement: number;
	/** Leads that reached Claude and came back scored. */
	scored: number;
	scoredAgreed: number;
	scoredAgreement: number | undefined;
	refusedByScreen: number;
	errors: number;
	/** label -> outcome -> count */
	confusion: Record<Label, Record<Outcome, number>>;
	/** Hot leads called cold, and cold leads called hot. */
	hotColdSwaps: number;
	calls: number;
	totalCostUsd: number;
	costPerScoredLeadUsd: number | undefined;
	costPer100LeadsUsd: number;
	inputTokensPerCall: number | undefined;
	outputTokensPerCall: number | undefined;
	medianMs: number | undefined;
	p95Ms: number | undefined;
}

export function summarise(results: LeadResult[]): Summary {
	const confusion = Object.fromEntries(
		LABELS.map((label) => [label, Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0]))]),
	) as Record<Label, Record<Outcome, number>>;
	for (const result of results) confusion[result.label][result.outcome] += 1;

	const agreed = results.filter((result) => result.outcome === result.label).length;
	const scored = results.filter((result) => ['hot', 'warm', 'cold'].includes(result.outcome));
	const scoredAgreed = scored.filter((result) => result.outcome === result.label).length;
	const withUsage = results.filter((result) => result.usage !== undefined);
	const totalCostUsd = results.reduce((sum, result) => sum + (result.costUsd ?? 0), 0);
	const durations = scored.flatMap((result) =>
		result.durationMs === undefined ? [] : [result.durationMs],
	);
	const mean = (values: number[]) =>
		values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0) / values.length;

	return {
		leads: results.length,
		agreed,
		agreement: results.length === 0 ? 0 : agreed / results.length,
		scored: scored.length,
		scoredAgreed,
		scoredAgreement: scored.length === 0 ? undefined : scoredAgreed / scored.length,
		refusedByScreen: results.filter((result) => result.outcome === 'refuse').length,
		errors: results.filter((result) => result.outcome === 'error').length,
		confusion,
		hotColdSwaps: confusion.hot.cold + confusion.cold.hot,
		calls: results.reduce((sum, result) => sum + result.calls, 0),
		totalCostUsd,
		costPerScoredLeadUsd: scored.length === 0 ? undefined : totalCostUsd / scored.length,
		costPer100LeadsUsd: results.length === 0 ? 0 : (totalCostUsd / results.length) * 100,
		inputTokensPerCall: mean(withUsage.map((result) => result.usage!.inputTokens)),
		outputTokensPerCall: mean(withUsage.map((result) => result.usage!.outputTokens)),
		medianMs: percentile(durations, 50),
		p95Ms: percentile(durations, 95),
	};
}
