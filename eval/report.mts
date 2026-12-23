// Turns a results file into the Markdown summary and the README's results section.

import type { Label, LeadResult, Outcome, Prices, Summary } from './metrics.mts';

export interface RunFile {
	runAt: string;
	model: string;
	effort: string;
	maxTokens: number;
	apiVersion: string;
	thresholds: { hot: number; warm: number };
	prices: Prices;
	/** Set when the call cap or the budget stopped the run before every lead was tried. */
	stoppedEarly?: string;
	results: LeadResult[];
	summary: Summary;
}

export const percent = (value: number | undefined) =>
	value === undefined ? 'n/a' : `${(value * 100).toFixed(1)}%`;
export const dollars = (value: number | undefined) =>
	value === undefined
		? 'n/a'
		: value === 0
			? '$0'
			: // Three significant figures for fractions of a cent: $0.000195, not $0.00019 or $0.0002.
				`$${value < 0.01 ? value.toPrecision(3) : value.toFixed(4)}`;
export const seconds = (ms: number | undefined) =>
	ms === undefined ? 'n/a' : `${(ms / 1000).toFixed(1)} s`;
const whole = (value: number | undefined) =>
	value === undefined ? 'n/a' : Math.round(value).toLocaleString('en-US');

const LABELS: Label[] = ['hot', 'warm', 'cold', 'refuse'];
const OUTCOMES: Outcome[] = ['hot', 'warm', 'cold', 'refuse', 'error'];

export function resultLine(run: RunFile): string {
	const s = run.summary;
	const date = run.runAt.slice(0, 10);
	const parts = [
		`**Result:** on ${s.leads} hand-labelled leads, ${run.model} (effort ${run.effort}) agreed with the label on ` +
			`${s.agreed} (${percent(s.agreement)}); on the ${s.scored} it scored, ${s.scoredAgreed} ` +
			`(${percent(s.scoredAgreement)}).`,
		`${s.hotColdSwaps} hot lead${s.hotColdSwaps === 1 ? ' was' : 's were'} called cold or the other way round.`,
		`Cost ${dollars(s.costPerScoredLeadUsd)} per scored lead; median ${seconds(s.medianMs)} from lead to checked score.`,
		`Measured ${date}.`,
	];
	if (s.errors > 0) parts.push(`${s.errors} lead${s.errors === 1 ? '' : 's'} ended in an error.`);
	if (run.stoppedEarly) parts.push(`The run stopped early: ${run.stoppedEarly}.`);
	return parts.join(' ');
}

export function confusionTable(summary: Summary): string {
	const rows = [
		'| Label ↓ / node → | hot | warm | cold | refused | error |',
		'| ---------------- | --: | ---: | ---: | ------: | ----: |',
	];
	for (const label of LABELS) {
		rows.push(
			`| ${label} | ${OUTCOMES.map((outcome) => summary.confusion[label][outcome]).join(' | ')} |`,
		);
	}
	return rows.join('\n');
}

export function resultsSection(run: RunFile): string {
	const s = run.summary;
	return [
		'| Measure | Value |',
		'| ------- | ----- |',
		`| Leads | ${s.leads}: ${s.scored + s.errors} sent to Claude, ${s.refusedByScreen} refused by the screen |`,
		`| Agreement with the hand labels, all leads | ${s.agreed} of ${s.leads} (${percent(s.agreement)}) |`,
		`| Agreement on the leads Claude scored | ${s.scoredAgreed} of ${s.scored} (${percent(s.scoredAgreement)}) |`,
		`| Hot called cold, or cold called hot | ${s.hotColdSwaps} |`,
		`| Errors (malformed, refused or failed calls) | ${s.errors} |`,
		`| API calls, retries included | ${s.calls} |`,
		`| Cost of the run | ${dollars(s.totalCostUsd)} |`,
		`| Cost per scored lead | ${dollars(s.costPerScoredLeadUsd)} |`,
		`| Cost per 100 leads, refused ones included | ${dollars(s.costPer100LeadsUsd)} |`,
		`| Tokens per call, mean | ${whole(s.inputTokensPerCall)} in, ${whole(s.outputTokensPerCall)} out (thinking included) |`,
		`| Lead in to checked score, median / 95th percentile | ${seconds(s.medianMs)} / ${seconds(s.p95Ms)} |`,
		'',
		confusionTable(s),
		'',
		`${run.model}, effort ${run.effort}, max_tokens ${run.maxTokens}, API version ${run.apiVersion}, thresholds ` +
			`${run.thresholds.hot} and ${run.thresholds.warm}, run ${run.runAt}. Cost is the \`usage\` each response ` +
			`returned, at $${run.prices.input} per million input tokens and $${run.prices.output} per million output ` +
			`tokens ([pricing](${run.prices.source}), checked ${run.prices.checked}). Time is measured around each call ` +
			'from this machine, so it includes the network. It is the node\'s part of "time to CRM" only: the HubSpot ' +
			'writes after it were not timed against a real account.',
	].join('\n');
}

export const MARKERS = {
	line: ['<!-- leadflow:result-line -->', '<!-- /leadflow:result-line -->'],
	section: ['<!-- leadflow:results -->', '<!-- /leadflow:results -->'],
} as const;

/** Writes the result line and the results section between their markers. Running it twice gives the same text. */
export function fillReadme(readme: string, run: RunFile): string {
	let text = readme;
	const parts: Array<[readonly [string, string], string]> = [
		[MARKERS.line, resultLine(run)],
		[MARKERS.section, resultsSection(run)],
	];
	for (const [[start, end], content] of parts) {
		const from = text.indexOf(start);
		const to = text.indexOf(end);
		if (from === -1 || to === -1 || to < from)
			throw new Error(`README.md has no ${start} ... ${end} markers`);
		text = `${text.slice(0, from + start.length)}\n${content}\n${text.slice(to)}`;
	}
	return text;
}

export function markdownReport(run: RunFile): string {
	const misses = run.results.filter((result) => result.outcome !== result.label);
	const lines = [
		'# Eval results',
		'',
		resultLine(run),
		'',
		resultsSection(run),
		'',
		'## Leads where the node and the label differ',
		'',
	];
	if (misses.length === 0) lines.push('None.');
	else {
		lines.push(
			'| Lead | Label | Node | Score | First reason or error |',
			'| ---- | ----- | ---- | ----: | ---- |',
		);
		for (const miss of misses) {
			const note = (miss.error ?? miss.refusal?.detail ?? miss.reasons?.[0] ?? '').replace(
				/\|/g,
				'\\|',
			);
			lines.push(
				`| ${miss.id} | ${miss.label} | ${miss.outcome} | ${miss.score ?? ''} | ${note} |`,
			);
		}
	}
	return `${lines.join('\n')}\n`;
}
