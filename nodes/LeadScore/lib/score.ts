// Score one lead: screen it, ask Claude, check the answer, turn the score into a band.

import { LeadflowError, parseScoreAnswer, readModelText } from './answer';
import type { SendRequest, Usage } from './claude';
import type { Lead } from './lead';
import { buildScoreRequest, type ModelSettings, type Thresholds } from './prompt';
import { DEFAULT_SCREEN_OPTIONS, type Refusal, screenLead, type ScreenOptions } from './screen';

export type Band = 'hot' | 'warm' | 'cold';

export interface ScoredLead {
	status: 'scored';
	score: number;
	band: Band;
	reasons: string[];
	missingInfo: string[];
	model: string;
	usage: Usage;
	durationMs: number;
}

export interface RefusedLead {
	status: 'refused';
	refusal: Refusal;
}

export type LeadScore = ScoredLead | RefusedLead;

export interface ScoreOptions {
	rules: string;
	thresholds: Thresholds;
	model: ModelSettings;
	screen?: ScreenOptions;
	/** For tests; defaults to Date.now. */
	now?: () => number;
}

export async function scoreLead(
	lead: Lead,
	options: ScoreOptions,
	send: SendRequest,
): Promise<LeadScore> {
	checkSettings(options);
	const refusal = screenLead(lead, options.screen ?? DEFAULT_SCREEN_OPTIONS);
	if (refusal !== null) return { status: 'refused', refusal };

	const now = options.now ?? Date.now;
	const started = now();
	const request = buildScoreRequest(lead, options.rules, options.thresholds, options.model);
	const response = await send(request);
	const reply = readModelText(response, options.model.maxTokens);
	const answer = parseScoreAnswer(reply.text);
	return {
		status: 'scored',
		score: answer.score,
		band: bandFor(answer.score, options.thresholds),
		reasons: answer.reasons,
		missingInfo: answer.missingInfo,
		model: reply.model || options.model.model,
		usage: reply.usage,
		durationMs: now() - started,
	};
}

export function bandFor(score: number, thresholds: Thresholds): Band {
	if (score >= thresholds.hot) return 'hot';
	if (score >= thresholds.warm) return 'warm';
	return 'cold';
}

function checkSettings(options: ScoreOptions): void {
	const { hot, warm } = options.thresholds;
	const whole = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100;
	if (!whole(hot) || !whole(warm) || warm >= hot) {
		throw new LeadflowError(
			'settings',
			`The thresholds must be whole numbers from 0 to 100 with Warm below Hot; got Hot ${hot} and Warm ${warm}.`,
		);
	}
	if (options.rules.trim() === '') {
		throw new LeadflowError(
			'settings',
			'Business Rules is empty. Write what makes a good lead for this business.',
		);
	}
	checkModelSettings(options.model);
}

/** Shared by both operations: a bad model setting fails before any call. */
export function checkModelSettings(settings: ModelSettings): void {
	const { maxTokens } = settings;
	if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 16000) {
		throw new LeadflowError(
			'settings',
			`Max Tokens must be a whole number from 256 to 16000; got ${maxTokens}.`,
		);
	}
	if (settings.model.trim() === '') {
		throw new LeadflowError('settings', 'Model is empty.');
	}
}
