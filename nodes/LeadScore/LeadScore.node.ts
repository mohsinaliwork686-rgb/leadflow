import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { LeadflowError } from './lib/answer';
import {
	ANTHROPIC_VERSION,
	DEFAULT_MODEL,
	type Effort,
	messagesUrl,
	type SendRequest,
} from './lib/claude';
import { type Lead, toLead } from './lib/lead';
import type { ModelSettings } from './lib/prompt';
import { draftReply } from './lib/reply';
import { scoreLead } from './lib/score';
import { DEFAULT_SCREEN_OPTIONS, parsePhraseList } from './lib/screen';
import { leadFields, replyFields, scoreFields } from './LeadScoreDescription';

export const CREDENTIAL_NAME = 'leadflowAnthropicApi';

export class LeadScore implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'LeadScore',
		name: 'leadScore',
		icon: { light: 'file:../../icons/leadscore.svg', dark: 'file:../../icons/leadscore.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Score new leads with Claude against your own rules, with reasons and the missing information',
		defaults: {
			name: 'LeadScore',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: CREDENTIAL_NAME,
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [{ name: 'Lead', value: 'lead' }],
				default: 'lead',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['lead'] } },
				options: [
					{
						name: 'Score',
						value: 'score',
						description: 'Score a lead against your rules, or refuse it if it is empty or spam',
						action: 'Score a lead',
					},
					{
						name: 'Draft Reply',
						value: 'draftReply',
						description: 'Write a first reply for a person to check and send. Nothing is sent.',
						action: 'Draft a reply to a lead',
					},
				],
				default: 'score',
			},
			...leadFields,
			...scoreFields,
			...replyFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const credentials = await this.getCredentials(CREDENTIAL_NAME);
		const url = messagesUrl(typeof credentials.baseUrl === 'string' ? credentials.baseUrl : '');

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const options = this.getNodeParameter('options', i, {}) as IDataObject;
				const timeout = numberOption(options.timeout, 60000);
				const send: SendRequest = async (body) =>
					await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL_NAME, {
						method: 'POST',
						url,
						headers: { 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
						body,
						json: true,
						timeout,
					});
				const lead = readLead(this, i, options);
				const model: ModelSettings = {
					model: stringOption(options.model, DEFAULT_MODEL),
					effort: stringOption(options.effort, 'low') as Effort,
					maxTokens: numberOption(options.maxTokens, 2048),
				};

				let json: IDataObject;
				if (operation === 'draftReply') {
					const reply = await draftReply(
						lead,
						{
							businessName: this.getNodeParameter('businessName', i, '') as string,
							senderName: this.getNodeParameter('senderName', i, '') as string,
							businessDetails: this.getNodeParameter('businessDetails', i, '') as string,
							missingInfo: toList(this.getNodeParameter('missingInfo', i, [])),
						},
						{ model },
						send,
					);
					json = { ...items[i].json, leadReply: reply as unknown as IDataObject };
				} else {
					const score = await scoreLead(
						lead,
						{
							rules: this.getNodeParameter('businessRules', i) as string,
							thresholds: {
								hot: this.getNodeParameter('hotThreshold', i) as number,
								warm: this.getNodeParameter('warmThreshold', i) as number,
							},
							model,
							screen: {
								...DEFAULT_SCREEN_OPTIONS,
								useBuiltInSpamPhrases: options.useBuiltInSpamPhrases !== false,
								extraSpamPhrases: parsePhraseList(stringOption(options.extraSpamPhrases, '')),
							},
						},
						send,
					);
					json = { ...items[i].json, leadScore: score as unknown as IDataObject };
				}
				returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { ...items[i].json, error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof LeadflowError) {
					throw new NodeOperationError(this.getNode(), error.message, {
						itemIndex: i,
						description: error.detail,
					});
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

function readLead(context: IExecuteFunctions, i: number, options: IDataObject): Lead {
	return toLead({
		name: context.getNodeParameter('name', i, ''),
		email: context.getNodeParameter('email', i, ''),
		company: context.getNodeParameter('company', i, ''),
		phone: context.getNodeParameter('phone', i, ''),
		message: context.getNodeParameter('message', i, ''),
		source: options.source,
		honeypot: options.honeypot,
	});
}

/** A list from Score's output, or text with one item per line. Blank items are dropped. */
function toList(value: unknown): string[] {
	const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n') : [];
	return items
		.filter((item): item is string => typeof item === 'string')
		.map((item) => item.trim())
		.filter((item) => item !== '')
		.slice(0, 5);
}

function stringOption(value: unknown, fallback: string): string {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function numberOption(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
