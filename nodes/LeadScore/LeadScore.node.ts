import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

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
		],
	};

	// The shell: items pass through untouched until scoring is built.
	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return [this.getInputData()];
	}
}
