// A fake Messages API. It checks what a real request must carry (the key as a bearer token, the API version, a JSON
// schema) and answers in the shape the real API documents, so the node's own checks run on its answers.

import { type FakeServer, type RecordedRequest, startFake } from './server.mts';

export interface FakeAnthropicOptions {
	apiKey: string;
	/** The score to give an enquiry. */
	score: (enquiry: string) => number;
	host?: string;
}

const USAGE = {
	input_tokens: 1200,
	output_tokens: 150,
	cache_creation_input_tokens: 0,
	cache_read_input_tokens: 0,
};

export async function startFakeAnthropic(options: FakeAnthropicOptions): Promise<FakeServer> {
	const handler = (request: RecordedRequest) => {
		const error = (status: number, type: string, message: string) => ({
			status,
			body: { type: 'error', error: { type, message } },
		});
		if (request.headers.authorization !== `Bearer ${options.apiKey}`) {
			return error(401, 'authentication_error', 'invalid api key');
		}
		if (request.headers['anthropic-version'] !== '2026-10-21') {
			return error(400, 'invalid_request_error', 'anthropic-version header is missing or unknown');
		}
		if (request.method !== 'POST' || request.path !== '/v1/messages') {
			return error(404, 'not_found_error', 'not found');
		}
		const body = request.body as {
			model?: string;
			messages?: Array<{ content: string }>;
			output_config?: { format?: { schema?: { properties?: Record<string, unknown> } } };
			temperature?: unknown;
		};
		if (body.temperature !== undefined) {
			return error(
				400,
				'invalid_request_error',
				'temperature is not supported on this API version',
			);
		}
		const fields = Object.keys(body.output_config?.format?.schema?.properties ?? {});
		const prompt = body.messages?.[0]?.content ?? '';
		const enquiry = prompt.slice(prompt.indexOf('<enquiry>'));
		let answer: unknown;
		if (fields.includes('score')) {
			const score = options.score(enquiry);
			answer = {
				score,
				reasons: [`Scored ${score} by the fake.`],
				missing_info: score >= 70 ? ['When they can host a site visit'] : ['Their budget'],
			};
		} else if (fields.includes('subject')) {
			answer = {
				subject: 'Your garden room enquiry',
				body: 'Hello, thanks for getting in touch. Sam',
			};
		} else {
			return error(400, 'invalid_request_error', 'expected a json_schema output format');
		}
		return {
			status: 200,
			body: {
				id: `msg_fake_${Date.now()}`,
				type: 'message',
				role: 'assistant',
				model: body.model,
				content: [
					{ type: 'thinking', thinking: '', signature: 'fake' },
					{ type: 'text', text: JSON.stringify(answer) },
				],
				stop_reason: 'end_turn',
				stop_details: null,
				usage: USAGE,
			},
		};
	};
	return await startFake(handler, options.host);
}

/** A Slack incoming webhook: takes JSON with a "text" field and answers "ok". */
export async function startFakeSlack(host?: string): Promise<FakeServer> {
	return await startFake((request) => {
		const text = (request.body as { text?: unknown } | undefined)?.text;
		if (request.method !== 'POST' || typeof text !== 'string' || text === '') {
			return { status: 400, body: 'invalid_payload', contentType: 'text/plain' };
		}
		return { status: 200, body: 'ok', contentType: 'text/plain' };
	}, host);
}
