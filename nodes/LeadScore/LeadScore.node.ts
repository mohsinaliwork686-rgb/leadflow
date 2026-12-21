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
import { scoreLead } from './lib/score';
import { DEFAULT_SCREEN_OPTIONS, parsePhraseList } from './lib/screen';
import { leadFields, scoreFields } from './LeadScoreDescription';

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
				],
				default: 'score',
			},
			...leadFields,
			...scoreFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const credentials = await this.getCredentials(CREDENTIAL_NAME);
		const url = messagesUrl(typeof credentials.baseUrl === 'string' ? credentials.baseUrl : '');

		for (let i = 0; i < items.length; i++) {
			try {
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
				const result = await scoreLead(
					lead,
					{
						rules: this.getNodeParameter('businessRules', i) as string,
						thresholds: {
							hot: this.getNodeParameter('hotThreshold', i) as number,
							warm: this.getNodeParameter('warmThreshold', i) as number,
						},
						model: {
							model: stringOption(options.model, DEFAULT_MODEL),
							effort: stringOption(options.effort, 'low') as Effort,
							maxTokens: numberOption(options.maxTokens, 2048),
						},
						screen: {
							...DEFAULT_SCREEN_OPTIONS,
							useBuiltInSpamPhrases: options.useBuiltInSpamPhrases !== false,
							extraSpamPhrases: parsePhraseList(stringOption(options.extraSpamPhrases, '')),
						},
					},
					send,
				);
				returnData.push({
					json: { ...items[i].json, leadScore: result as unknown as IDataObject },
					pairedItem: { item: i },
				});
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

function stringOption(value: unknown, fallback: string): string {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function numberOption(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
