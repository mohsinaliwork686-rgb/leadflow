// The eval runner and its arithmetic, offline: the runner is pointed at the fake Messages API, so no key and no
// money. Needs `npm run build` first, because the runner uses the built node code.

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
	costUsd,
	HAIKU_5_5_PRICES,
	type LeadResult,
	maxCallCostUsd,
	percentile,
	summarise,
} from '../eval/metrics.mts';
import { fillReadme, MARKERS, resultLine, type RunFile } from '../eval/report.mts';
import { startFakeAnthropic } from './fakes/anthropic.mts';
import type { FakeServer } from './fakes/server.mts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);
const usage = (inputTokens: number, outputTokens: number) => ({
	inputTokens,
	outputTokens,
	cacheCreationInputTokens: 0,
	cacheReadInputTokens: 0,
});

describe('eval arithmetic', () => {
	it('prices usage at the published Haiku 5.5 rates', () => {
		expect(HAIKU_5_5_PRICES).toMatchObject({
			input: 0.1,
			output: 0.5,
			cacheWrite: 0.125,
			cacheRead: 0.01,
		});
		expect(costUsd(usage(1200, 150), HAIKU_5_5_PRICES)).toBeCloseTo(0.000195, 12);
		expect(
			costUsd(
				{
					inputTokens: 0,
					outputTokens: 0,
					cacheCreationInputTokens: 1_000_000,
					cacheReadInputTokens: 1_000_000,
				},
				HAIKU_5_5_PRICES,
			),
		).toBeCloseTo(0.135, 12);
	});

	it('bounds a call by its prompt bytes, an allowance for the API, and max_tokens', () => {
		expect(maxCallCostUsd(3000, 2048, HAIKU_5_5_PRICES)).toBeCloseTo(
			(5000 * 0.1 + 2048 * 0.5) / 1e6,
			12,
		);
	});

	it('takes nearest-rank percentiles', () => {
		expect(percentile([], 50)).toBeUndefined();
		expect(percentile([5, 1, 3], 50)).toBe(3);
		expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
		expect(percentile([1, 2, 3, 4], 50)).toBe(2);
	});

	it('counts agreement over all leads and over the scored ones, and paid-for errors', () => {
		const results: LeadResult[] = [
			{
				id: 'a',
				label: 'hot',
				outcome: 'hot',
				score: 80,
				durationMs: 1000,
				usage: usage(1000, 100),
				costUsd: 0.00015,
				calls: 1,
			},
			{
				id: 'b',
				label: 'hot',
				outcome: 'cold',
				score: 20,
				durationMs: 3000,
				usage: usage(1000, 100),
				costUsd: 0.00015,
				calls: 1,
			},
			{
				id: 'c',
				label: 'warm',
				outcome: 'warm',
				score: 50,
				durationMs: 2000,
				usage: usage(1000, 100),
				costUsd: 0.00015,
				calls: 1,
			},
			{
				id: 'd',
				label: 'cold',
				outcome: 'error',
				error: 'malformed',
				usage: usage(1000, 100),
				costUsd: 0.00015,
				calls: 2,
			},
			{ id: 'e', label: 'refuse', outcome: 'refuse', calls: 0 },
		];
		const summary = summarise(results);
		expect(summary).toMatchObject({
			leads: 5,
			agreed: 3,
			agreement: 0.6,
			scored: 3,
			scoredAgreed: 2,
			refusedByScreen: 1,
			errors: 1,
			hotColdSwaps: 1,
			calls: 5,
			medianMs: 2000,
			p95Ms: 3000,
			inputTokensPerCall: 1000,
		});
		expect(summary.scoredAgreement).toBeCloseTo(2 / 3, 12);
		expect(summary.totalCostUsd).toBeCloseTo(0.0006, 12);
		expect(summary.costPerScoredLeadUsd).toBeCloseTo(0.0002, 12);
		expect(summary.costPer100LeadsUsd).toBeCloseTo(0.012, 12);
		expect(summary.confusion.hot).toEqual({ hot: 1, warm: 0, cold: 1, refuse: 0, error: 0 });
	});
});

describe('filling the README', () => {
	const runFile = (overrides: Partial<RunFile> = {}): RunFile => {
		const results: LeadResult[] = [
			{
				id: 'a',
				label: 'hot',
				outcome: 'hot',
				score: 80,
				durationMs: 1500,
				usage: usage(1200, 150),
				costUsd: 0.000195,
				calls: 1,
			},
			{ id: 'b', label: 'refuse', outcome: 'refuse', calls: 0 },
		];
		return {
			runAt: '2026-12-23T10:00:00.000Z',
			model: 'claude-haiku-5-5',
			effort: 'low',
			maxTokens: 2048,
			apiVersion: '2026-10-21',
			thresholds: { hot: 70, warm: 40 },
			prices: HAIKU_5_5_PRICES,
			results,
			summary: summarise(results),
			...overrides,
		};
	};
	const readme = [
		'# x',
		MARKERS.line[0],
		'The eval has not been run yet.',
		MARKERS.line[1],
		'',
		MARKERS.section[0],
		'No numbers yet.',
		MARKERS.section[1],
		'',
	].join('\n');

	it('writes the result line from the numbers in the run', () => {
		expect(resultLine(runFile())).toBe(
			'**Result:** on 2 hand-labelled leads, claude-haiku-5-5 (effort low) agreed with the label on 2 (100.0%); ' +
				'on the 1 it scored, 1 (100.0%). 0 hot leads were called cold or the other way round. Cost $0.000195 per ' +
				'scored lead; median 1.5 s from lead to checked score. Measured 2026-12-23.',
		);
	});

	it('replaces only what is between the markers, and a second fill changes nothing', () => {
		const once = fillReadme(readme, runFile());
		expect(once).not.toContain('has not been run yet');
		expect(once).not.toContain('No numbers yet');
		expect(once.startsWith('# x\n')).toBe(true);
		expect(once).toContain('| Agreement on the leads Claude scored | 1 of 1 (100.0%) |');
		expect(fillReadme(once, runFile())).toBe(once);
	});

	it('refuses a README without the markers', () => {
		expect(() => fillReadme('# no markers', runFile())).toThrow('README.md has no');
	});

	// True before the eval has been run and after its numbers are in, so it holds in the commit that adds them.
	it("finds both pairs of markers in the project's README, once each", () => {
		const projectReadme = readFileSync(join(ROOT, 'README.md'), 'utf8');
		for (const marker of [...MARKERS.line, ...MARKERS.section]) {
			expect(projectReadme.split(marker)).toHaveLength(2);
		}
		const filled = fillReadme(projectReadme, runFile());
		expect(filled).toContain(resultLine(runFile()));
		expect(filled).toContain('| Agreement on the leads Claude scored | 1 of 1 (100.0%) |');
		expect(fillReadme(filled, runFile())).toBe(filled);
	});
});

describe('eval/run.mts', () => {
	const KEY = 'test-eval-key';
	let fake: FakeServer;
	let out: string;

	beforeAll(async () => {
		if (!existsSync(join(ROOT, 'dist/nodes/LeadScore/lib/score.js')))
			throw new Error('Build first: npm run build');
		fake = await startFakeAnthropic({
			apiKey: KEY,
			host: '127.0.0.1',
			score: (enquiry) => (enquiry.includes('$') ? 80 : 30),
		});
		out = mkdtempSync(join(tmpdir(), 'leadflow-eval-'));
	});
	afterAll(async () => {
		await fake.close();
		rmSync(out, { recursive: true, force: true });
	});

	const runEval = async (args: string[], env: Record<string, string>) =>
		await run(process.execPath, ['eval/run.mts', '--base-url', fake.url, '--out', out, ...args], {
			cwd: ROOT,
			env,
		}).then(
			(result) => ({ code: 0, ...result }),
			(error: { code: number; stdout: string; stderr: string }) => error,
		);

	it('refuses to start without ANTHROPIC_API_KEY, and sends nothing', async () => {
		const result = await runEval([], {});
		expect(result.code).toBe(2);
		expect(result.stderr).toContain('ANTHROPIC_API_KEY is not set, so nothing was sent.');
		expect(fake.requests).toHaveLength(0);
	});

	it('refuses when the upper bound on cost is over the budget, and sends nothing', async () => {
		const result = await runEval(['--budget', '0.01'], { ANTHROPIC_API_KEY: KEY });
		expect(result.code).toBe(2);
		expect(result.stdout).toMatch(/Upper bound on cost: \$0\.\d{4}/);
		expect(result.stderr).toContain('the upper bound is over the budget. Nothing was sent.');
		expect(fake.requests).toHaveLength(0);
	});

	it('scores every lead the screen lets through, once, and writes consistent results', async () => {
		const result = await runEval([], { ANTHROPIC_API_KEY: KEY });
		expect(result.code).toBe(0);
		expect(fake.requests).toHaveLength(88);
		expect(
			fake.requests.every((request) => request.headers.authorization === `Bearer ${KEY}`),
		).toBe(true);

		const text = readFileSync(join(out, 'latest.json'), 'utf8');
		expect(text).not.toContain(KEY);
		const runFile = JSON.parse(text) as RunFile;
		expect(runFile.results).toHaveLength(100);
		expect(runFile.results.filter((lead) => lead.outcome === 'refuse')).toHaveLength(12);
		expect(
			runFile.results.filter((lead) => lead.outcome === 'refuse').every((lead) => lead.calls === 0),
		).toBe(true);
		const agreed = runFile.results.filter((lead) => lead.outcome === lead.label).length;
		expect(runFile.summary).toMatchObject({ leads: 100, agreed, scored: 88, errors: 0, calls: 88 });
		// The fake reports 1,200 input and 150 output tokens per call.
		expect(runFile.summary.totalCostUsd).toBeCloseTo(88 * 0.000195, 10);
		expect(runFile.summary.costPerScoredLeadUsd).toBeCloseTo(0.000195, 10);
		expect(readFileSync(join(out, 'latest.md'), 'utf8')).toContain(resultLine(runFile));
	});

	it('stops at the first answer every call would get, such as a rejected key', async () => {
		const before = fake.requests.length;
		const result = await runEval([], { ANTHROPIC_API_KEY: 'not-the-key' });
		expect(result.code).toBe(1);
		expect(fake.requests).toHaveLength(before + 1);
		const runFile = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8')) as RunFile;
		expect(runFile.stoppedEarly).toMatch(
			/^the API answered HTTP 401: invalid api key for L\d{3}, which every call would get$/,
		);
		expect(runFile.summary).toMatchObject({ scored: 0, errors: 1, calls: 1 });
		expect(result.stdout).toContain(`The run stopped early: ${runFile.stoppedEarly}.`);
	});
});
