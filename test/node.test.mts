import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { LeadflowAnthropicApi } from '../credentials/LeadflowAnthropicApi.credentials';
import { LeadScore } from '../nodes/LeadScore/LeadScore.node';
import { replyResponse, RULES, scoreResponse } from './fixtures.mts';

type Helper = (credential: string, request: IDataObject) => Promise<unknown>;

interface FakeOptions {
	items: IDataObject[];
	params?: (item: IDataObject) => IDataObject;
	helper?: Helper;
	continueOnFail?: boolean;
	baseUrl?: string;
}

/** Just enough of n8n's IExecuteFunctions to run the node: parameters are already resolved per item. */
function fakeContext(options: FakeOptions) {
	const helper = vi.fn(options.helper ?? (async () => scoreResponse(75)));
	const params = (item: IDataObject): IDataObject => ({
		resource: 'lead',
		operation: 'score',
		name: item.name,
		email: item.email,
		company: item.company,
		phone: item.phone,
		message: item.message,
		businessRules: RULES,
		hotThreshold: 70,
		warmThreshold: 40,
		options: {},
		...(options.params?.(item) ?? {}),
	});
	const context = {
		getInputData: (): INodeExecutionData[] => options.items.map((json) => ({ json })),
		getNodeParameter: (name: string, i: number, fallback?: unknown) =>
			params(options.items[i])[name] ?? fallback,
		getCredentials: async () => ({
			apiKey: 'test-key',
			baseUrl: options.baseUrl ?? 'https://api.anthropic.com',
		}),
		getNode: () => ({
			id: 'node-1',
			name: 'LeadScore',
			type: 'n8n-nodes-leadscore.leadScore',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => options.continueOnFail ?? false,
		helpers: { httpRequestWithAuthentication: helper },
	};
	return { context: context as unknown as IExecuteFunctions, helper };
}

const realLead = {
	name: 'Jordan Sample',
	email: 'jordan@example.com',
	message: 'We want a 3x4m garden office in Asheville, budget about $22,000, built by March.',
};

async function run(options: FakeOptions) {
	const { context, helper } = fakeContext(options);
	const [output] = await new LeadScore().execute.call(context);
	return { output, helper };
}

describe('LeadScore node, Score', () => {
	it('sends one request per lead through the credential, to the Messages API', async () => {
		const { helper } = await run({ items: [realLead] });
		expect(helper).toHaveBeenCalledTimes(1);
		const [credential, request] = helper.mock.calls[0];
		expect(credential).toBe('leadflowAnthropicApi');
		expect(request).toMatchObject({
			method: 'POST',
			url: 'https://api.anthropic.com/v1/messages',
			headers: { 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
			json: true,
			timeout: 60000,
		});
		const body = request.body as IDataObject;
		expect(body.model).toBe('claude-haiku-5-5');
		expect(body.max_tokens).toBe(2048);
		expect((body.output_config as IDataObject).effort).toBe('low');
		// The key is added by the credential, never by the node.
		expect(JSON.stringify(request)).not.toContain('test-key');
	});

	it("keeps the item's fields, adds leadScore and links each output to its input", async () => {
		const { output } = await run({ items: [{ ...realLead, formId: 'contact-page' }] });
		expect(output).toHaveLength(1);
		expect(output[0].pairedItem).toEqual({ item: 0 });
		expect(output[0].json.formId).toBe('contact-page');
		expect(output[0].json.leadScore).toMatchObject({ status: 'scored', score: 75, band: 'hot' });
	});

	it('refuses an empty and a spam lead without calling Claude, and still scores the real one', async () => {
		const items = [
			{ ...realLead, message: '   ' },
			{ ...realLead, message: 'Cheap backlinks for your site, 500 for $5.' },
			realLead,
		];
		const { output, helper } = await run({ items });
		expect(helper).toHaveBeenCalledTimes(1);
		expect(output.map((item) => (item.json.leadScore as IDataObject).status)).toEqual([
			'refused',
			'refused',
			'scored',
		]);
		expect(output[0].json.leadScore).toEqual({
			status: 'refused',
			refusal: { code: 'empty', detail: 'The enquiry has no message to score.' },
		});
		expect(output.map((item) => item.pairedItem)).toEqual([{ item: 0 }, { item: 1 }, { item: 2 }]);
	});

	it('refuses a lead whose honeypot field is filled in', async () => {
		const { output, helper } = await run({
			items: [realLead],
			params: () => ({ options: { honeypot: 'http://bot.example.net' } }),
		});
		expect(helper).not.toHaveBeenCalled();
		expect((output[0].json.leadScore as IDataObject).status).toBe('refused');
	});

	it('uses the options and the base URL from the credential', async () => {
		const { helper } = await run({
			items: [realLead],
			baseUrl: 'http://gateway.example.com/',
			params: () => ({
				options: { model: 'claude-sonnet-5-5', effort: 'medium', maxTokens: 4000, timeout: 5000 },
			}),
		});
		const request = helper.mock.calls[0][1];
		expect(request.url).toBe('http://gateway.example.com/v1/messages');
		expect(request.timeout).toBe(5000);
		expect(request.body).toMatchObject({
			model: 'claude-sonnet-5-5',
			max_tokens: 4000,
			output_config: { effort: 'medium' },
		});
	});

	it('bands each lead with the thresholds set on the node', async () => {
		const { output } = await run({
			items: [realLead],
			params: () => ({ hotThreshold: 90, warmThreshold: 60 }),
		});
		expect((output[0].json.leadScore as IDataObject).band).toBe('warm');
	});

	it('turns a malformed answer into a NodeOperationError with the start of the answer', async () => {
		const { context } = fakeContext({ items: [realLead], helper: async () => scoreResponse(140) });
		const error = await new LeadScore().execute.call(context).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as NodeOperationError).message).toContain(
			'score must be a whole number from 0 to 100, got 140',
		);
		expect((error as NodeOperationError).description).toContain('Start of the answer:');
	});

	it('with Continue On Fail, turns the error into an error item and goes on', async () => {
		const answers = [scoreResponse(140), scoreResponse(20)];
		const { output } = await run({
			items: [realLead, realLead],
			helper: async () => answers.shift(),
			continueOnFail: true,
		});
		expect(output[0].json.error).toContain('got 140');
		expect(output[0].pairedItem).toEqual({ item: 0 });
		expect((output[1].json.leadScore as IDataObject).band).toBe('cold');
	});

	it('turns an HTTP failure into a NodeApiError that keeps the status', async () => {
		const httpError = Object.assign(new Error('Request failed with status code 401'), {
			name: 'AxiosError',
			isAxiosError: true,
			response: {
				status: 401,
				data: { type: 'error', error: { type: 'authentication_error', message: 'invalid x' } },
			},
		});
		const { context } = fakeContext({
			items: [realLead],
			helper: async () => {
				throw httpError;
			},
		});
		const error = await new LeadScore().execute.call(context).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeApiError);
		expect((error as NodeApiError).httpCode).toBe('401');
	});
});

describe('LeadScore node, Draft Reply', () => {
	const replyParams =
		(extra: IDataObject = {}) =>
		() => ({
			operation: 'draftReply',
			businessName: 'Blue Ridge Garden Rooms',
			senderName: 'Sam',
			businessDetails: 'Garden offices from $14,000.',
			missingInfo: ['Their budget', ' ', 'Where they live'],
			...extra,
		});

	it('adds leadReply and sends one request through the credential', async () => {
		const { output, helper } = await run({
			items: [realLead],
			params: replyParams(),
			helper: async () => replyResponse('Your garden office', 'Hi Jordan, thanks for asking.'),
		});
		expect(helper).toHaveBeenCalledTimes(1);
		expect(helper.mock.calls[0][0]).toBe('leadflowAnthropicApi');
		expect(output[0].json.leadReply).toMatchObject({
			status: 'drafted',
			subject: 'Your garden office',
			body: 'Hi Jordan, thanks for asking.',
		});
		expect(output[0].json.email).toBe('jordan@example.com');
		expect(output[0].pairedItem).toEqual({ item: 0 });
	});

	it('asks for the missing information, from a list or from lines of text', async () => {
		for (const missingInfo of [
			['Their budget', ' ', 'Where they live'],
			'Their budget\n\nWhere they live\n',
		]) {
			const { helper } = await run({
				items: [realLead],
				params: replyParams({ missingInfo }),
				helper: async () => replyResponse('a', 'b'),
			});
			const body = helper.mock.calls[0][1].body as { messages: Array<{ content: string }> };
			expect(body.messages[0].content).toContain('["Their budget","Where they live"]');
		}
	});

	it('fails clearly when Business Name is empty, before any call', async () => {
		const { context, helper } = fakeContext({
			items: [realLead],
			params: replyParams({ businessName: '' }),
		});
		const error = await new LeadScore().execute.call(context).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as NodeOperationError).message).toBe('Business Name is empty.');
		expect(helper).not.toHaveBeenCalled();
	});
});

describe('the credential', () => {
	const credential = new LeadflowAnthropicApi();

	it('sends the key as a bearer token, the way the docs give it', () => {
		expect(credential.name).toBe('leadflowAnthropicApi');
		expect(credential.authenticate).toEqual({
			type: 'generic',
			properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
		});
	});

	it('is tested by listing models, with the API version header', () => {
		expect(credential.test.request).toEqual({
			baseURL: '={{$credentials.baseUrl}}',
			url: '/v1/models',
			headers: { 'anthropic-version': '2026-10-21' },
		});
	});

	it('keeps the key hidden and defaults the base URL to the Claude API', () => {
		const [apiKey, baseUrl] = credential.properties;
		expect(apiKey.typeOptions).toEqual({ password: true });
		expect(baseUrl.default).toBe('https://api.anthropic.com');
	});
});
