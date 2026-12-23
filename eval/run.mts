// The eval: scores every labelled lead with the node's own code (from dist/) against the real Messages API, and
// writes eval/results/latest.json and latest.md. It spends money, so it is careful about it:
// - it refuses to start without ANTHROPIC_API_KEY in the environment (it never reads a key from a file);
// - it prints the most the run can cost before the first call, and refuses if that is over the budget;
// - it stops at a hard cap on calls and never sends more than the max_tokens cap.
//
//   npm run build
//   node eval/run.mts --plan        # what it would send and an upper bound on cost; no key, no calls
//   node eval/run.mts               # the real run
//
// Options: --budget <usd> (0.50), --max-calls <n> (120, at most 200), --max-tokens <n> (2048, at most 4096),
// --effort low|medium|high (low), --limit <n> (first n leads), --out <dir> (eval/results),
// --base-url <url> (https://api.anthropic.com; the tests point it at a fake).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
	costUsd,
	HAIKU_5_5_PRICES,
	type Label,
	type LeadResult,
	maxCallCostUsd,
	summarise,
	type Usage,
} from './metrics.mts';
import { markdownReport, resultLine, type RunFile } from './report.mts';

type ScoreLib = typeof import('../nodes/LeadScore/lib/score');
type ScreenLib = typeof import('../nodes/LeadScore/lib/screen');
type LeadLib = typeof import('../nodes/LeadScore/lib/lead');
type PromptLib = typeof import('../nodes/LeadScore/lib/prompt');
type ClaudeLib = typeof import('../nodes/LeadScore/lib/claude');

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const THRESHOLDS = { hot: 70, warm: 40 };
const RETRY_STATUSES = [429, 500, 502, 503, 529];
// Answers every later call would get too: a malformed request, a rejected key, no permission, an unknown model.
// The run stops at the first one instead of recording the same error for every lead.
const STOP_STATUSES = [400, 401, 403, 404];

class StopRun extends Error {}

function fail(message: string, code = 2): never {
	console.error(`eval: ${message}`);
	process.exit(code);
}

const { values: args } = parseArgs({
	options: {
		plan: { type: 'boolean', default: false },
		budget: { type: 'string', default: '0.50' },
		'max-calls': { type: 'string', default: '120' },
		'max-tokens': { type: 'string', default: '2048' },
		effort: { type: 'string', default: 'low' },
		limit: { type: 'string' },
		out: { type: 'string', default: join(ROOT, 'eval/results') },
		'base-url': { type: 'string', default: 'https://api.anthropic.com' },
	},
});

const budget = Number(args.budget);
const maxCalls = Number(args['max-calls']);
const maxTokens = Number(args['max-tokens']);
const effort = args.effort as 'low' | 'medium' | 'high';
if (!(budget > 0)) fail('--budget must be a number of dollars above 0');
if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 200)
	fail('--max-calls must be 1 to 200');
if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 4096)
	fail('--max-tokens must be 256 to 4096');
if (!['low', 'medium', 'high'].includes(effort)) fail('--effort must be low, medium or high');

const apiKey = process.env.ANTHROPIC_API_KEY ?? '';
if (!args.plan && apiKey.trim() === '') {
	fail(
		'ANTHROPIC_API_KEY is not set, so nothing was sent. Export it in this shell first ' +
			'(read -s ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY), or use --plan to see the run without a key.',
	);
}

const dist = (path: string) => join(ROOT, 'dist/nodes/LeadScore/lib', path);
if (!existsSync(dist('score.js'))) fail('dist/ is missing. Build first: npm run build');
const { scoreLead } = (await import(dist('score.js'))) as ScoreLib;
const { screenLead } = (await import(dist('screen.js'))) as ScreenLib;
const { toLead } = (await import(dist('lead.js'))) as LeadLib;
const { buildScoreRequest } = (await import(dist('prompt.js'))) as PromptLib;
const { ANTHROPIC_VERSION, DEFAULT_MODEL, messagesUrl } = (await import(
	dist('claude.js')
)) as ClaudeLib;

const prices = HAIKU_5_5_PRICES;
if (DEFAULT_MODEL !== prices.model)
	fail(`prices are for ${prices.model}, but the node's model is ${DEFAULT_MODEL}`);
const model = { model: DEFAULT_MODEL, effort, maxTokens };
const rules = readFileSync(join(ROOT, 'eval/rules.md'), 'utf8').trim();
let rows = readFileSync(join(ROOT, 'eval/leads.jsonl'), 'utf8')
	.split('\n')
	.filter((line) => line.trim() !== '')
	.map((line) => JSON.parse(line) as { id: string; label: Label; lead: Record<string, string> });
if (args.limit !== undefined) rows = rows.slice(0, Number(args.limit));

// The plan: which leads reach Claude, and the most each call can cost.
const planned = rows.map((row) => {
	const lead = toLead(row.lead);
	const refusal = screenLead(lead);
	const bytes = refusal
		? 0
		: Buffer.byteLength(JSON.stringify(buildScoreRequest(lead, rules, THRESHOLDS, model)), 'utf8');
	return { ...row, lead, refusal, maxCost: refusal ? 0 : maxCallCostUsd(bytes, maxTokens, prices) };
});
const toSend = planned.filter((row) => row.refusal === null);
const worstCall = Math.max(0, ...toSend.map((row) => row.maxCost));
const plannedCalls = Math.min(maxCalls, toSend.length * 2);
const maxRunCost =
	toSend.reduce((sum, row) => sum + row.maxCost, 0) + (plannedCalls - toSend.length) * worstCall;

console.log(
	[
		`${rows.length} leads: ${toSend.length} go to ${DEFAULT_MODEL}, ${rows.length - toSend.length} are refused by the screen.`,
		`Calls: one per lead, one retry on 429/5xx; never more than ${maxCalls}. max_tokens ${maxTokens}, effort ${effort}.`,
		`Upper bound on cost: $${maxRunCost.toFixed(4)}, counting each prompt byte as a token plus 2,000 tokens per call`,
		`for what the API adds, and the full max_tokens out, at $${prices.input}/$${prices.output} per million tokens.`,
		`Budget: $${budget.toFixed(2)}.`,
	].join('\n'),
);
if (maxRunCost > budget)
	fail('the upper bound is over the budget. Nothing was sent. Raise --budget to run it.');
if (args.plan) process.exit(0);

// The run. One lead at a time, so the times are not affected by other calls.
const url = messagesUrl(args['base-url']);
let calls = 0;
let spent = 0;
let stoppedEarly: string | undefined;
const results: LeadResult[] = [];

for (const row of planned) {
	if (row.refusal) {
		results.push({
			id: row.id,
			label: row.label,
			outcome: 'refuse',
			refusal: row.refusal,
			calls: 0,
		});
		continue;
	}
	if (calls >= maxCalls) {
		stoppedEarly = `the cap of ${maxCalls} calls was reached before ${row.id}`;
		break;
	}
	if (spent + 2 * row.maxCost > budget) {
		stoppedEarly = `the budget of $${budget.toFixed(2)} could not cover ${row.id}`;
		break;
	}

	let leadCalls = 0;
	const usage: Usage = {
		inputTokens: 0,
		outputTokens: 0,
		cacheCreationInputTokens: 0,
		cacheReadInputTokens: 0,
	};
	const send = async (body: unknown): Promise<unknown> => {
		for (let attempt = 1; ; attempt++) {
			if (calls >= maxCalls) throw new Error(`the cap of ${maxCalls} calls was reached`);
			calls++;
			leadCalls++;
			const response = await fetch(url, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${apiKey}`,
					'anthropic-version': ANTHROPIC_VERSION,
					'content-type': 'application/json',
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(60_000),
			});
			const text = await response.text();
			let json: any;
			try {
				json = JSON.parse(text);
			} catch {
				json = undefined;
			}
			// Every answer that comes back is paid for, including ones the node then rejects.
			if (json?.usage) {
				usage.inputTokens += json.usage.input_tokens ?? 0;
				usage.outputTokens += json.usage.output_tokens ?? 0;
				usage.cacheCreationInputTokens += json.usage.cache_creation_input_tokens ?? 0;
				usage.cacheReadInputTokens += json.usage.cache_read_input_tokens ?? 0;
			}
			if (response.ok) return json;
			if (attempt === 1 && RETRY_STATUSES.includes(response.status)) {
				const wait = Number(response.headers.get('retry-after') ?? '2');
				await new Promise((resolve) => setTimeout(resolve, Math.min(30, Math.max(1, wait)) * 1000));
				continue;
			}
			const message = `HTTP ${response.status}: ${json?.error?.message ?? text.slice(0, 200)}`;
			throw STOP_STATUSES.includes(response.status) ? new StopRun(message) : new Error(message);
		}
	};

	let result: LeadResult;
	try {
		const scored = await scoreLead(row.lead, { rules, thresholds: THRESHOLDS, model }, send);
		if (scored.status === 'refused') {
			result = {
				id: row.id,
				label: row.label,
				outcome: 'refuse',
				refusal: scored.refusal,
				calls: leadCalls,
			};
		} else {
			result = {
				id: row.id,
				label: row.label,
				outcome: scored.band,
				score: scored.score,
				reasons: scored.reasons,
				missingInfo: scored.missingInfo,
				durationMs: scored.durationMs,
				calls: leadCalls,
			};
		}
	} catch (error) {
		result = {
			id: row.id,
			label: row.label,
			outcome: 'error',
			error: (error as Error).message,
			calls: leadCalls,
		};
		if (error instanceof StopRun) {
			stoppedEarly = `the API answered ${error.message} for ${row.id}, which every call would get`;
		}
	}
	if (leadCalls > 0) {
		result.usage = usage;
		result.costUsd = costUsd(usage, prices);
		spent += result.costUsd;
	}
	results.push(result);
	process.stdout.write(
		`${row.id} ${row.label.padEnd(6)} -> ${result.outcome}${result.score === undefined ? '' : ` ${result.score}`}\n`,
	);
	if (stoppedEarly) break;
}

const run: RunFile = {
	runAt: new Date().toISOString(),
	model: DEFAULT_MODEL,
	effort,
	maxTokens,
	apiVersion: ANTHROPIC_VERSION,
	thresholds: THRESHOLDS,
	prices,
	...(stoppedEarly ? { stoppedEarly } : {}),
	results,
	summary: summarise(results),
};
mkdirSync(args.out, { recursive: true });
writeFileSync(join(args.out, 'latest.json'), `${JSON.stringify(run, null, '\t')}\n`);
writeFileSync(join(args.out, 'latest.md'), markdownReport(run));
console.log(
	`\n${resultLine(run)}\nWrote ${join(args.out, 'latest.json')} and latest.md. Spent about $${spent.toFixed(4)}.`,
);
if (stoppedEarly) process.exit(1);
