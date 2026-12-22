import type { INodeProperties } from 'n8n-workflow';

import { DEFAULT_MODEL } from './lib/claude';

const effortOption: INodeProperties = {
	displayName: 'Effort',
	name: 'effort',
	type: 'options',
	options: [
		{ name: 'Low', value: 'low' },
		{ name: 'Medium', value: 'medium' },
		{ name: 'High', value: 'high' },
	],
	default: 'low',
	description: 'How much Claude thinks before answering. Higher costs more and takes longer.',
};

const maxTokensOption: INodeProperties = {
	displayName: 'Max Tokens',
	name: 'maxTokens',
	type: 'number',
	typeOptions: { minValue: 256, maxValue: 16000 },
	default: 2048,
	description:
		"The most tokens Claude's answer may use, thinking included. The answer is checked, so a cut-off answer is an error, never used.",
};

const modelOption: INodeProperties = {
	displayName: 'Model',
	name: 'model',
	type: 'string',
	default: DEFAULT_MODEL,
	description: 'The Claude model ID',
};

const timeoutOption: INodeProperties = {
	displayName: 'Timeout',
	name: 'timeout',
	type: 'number',
	typeOptions: { minValue: 1000 },
	default: 60000,
	description: 'How long to wait for Claude, in milliseconds',
};

/** The lead's own fields. The defaults read the same names from the incoming item. */
export const leadFields: INodeProperties[] = [
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		default: '={{ $json.name }}',
		description: "The person's name",
		displayOptions: { show: { resource: ['lead'] } },
	},
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		placeholder: 'name@email.com',
		default: '={{ $json.email }}',
		description: "The person's email address",
		displayOptions: { show: { resource: ['lead'] } },
	},
	{
		displayName: 'Company',
		name: 'company',
		type: 'string',
		default: '={{ $json.company }}',
		description: 'Their company, if they gave one',
		displayOptions: { show: { resource: ['lead'] } },
	},
	{
		displayName: 'Phone',
		name: 'phone',
		type: 'string',
		default: '={{ $json.phone }}',
		description: 'Their phone number, if they gave one',
		displayOptions: { show: { resource: ['lead'] } },
	},
	{
		displayName: 'Message',
		name: 'message',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '={{ $json.message }}',
		description: 'What they wrote: the enquiry itself',
		displayOptions: { show: { resource: ['lead'] } },
	},
];

export const scoreFields: INodeProperties[] = [
	{
		displayName: 'Business Rules',
		name: 'businessRules',
		type: 'string',
		typeOptions: { rows: 8 },
		required: true,
		default: '',
		placeholder:
			'Hot: budget of $15,000 or more, in our service area, wants it within three months.\nCold: outside the area, or a budget under $8,000.',
		description:
			'What makes a good lead for this business, in plain English. Claude scores against these rules.',
		displayOptions: { show: { resource: ['lead'], operation: ['score'] } },
	},
	{
		displayName: 'Hot Threshold',
		name: 'hotThreshold',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 70,
		description: 'A score at or above this is a hot lead',
		displayOptions: { show: { resource: ['lead'], operation: ['score'] } },
	},
	{
		displayName: 'Warm Threshold',
		name: 'warmThreshold',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 99 },
		default: 40,
		description:
			'A score at or above this, and below the hot threshold, is a warm lead. Below it is cold.',
		displayOptions: { show: { resource: ['lead'], operation: ['score'] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['lead'], operation: ['score'] } },
		options: [
			effortOption,
			{
				displayName: 'Extra Spam Phrases',
				name: 'extraSpamPhrases',
				type: 'string',
				default: '',
				placeholder: 'free trial, sponsored post',
				description:
					'More phrases that mark an enquiry as spam, separated by commas. Spam is refused without calling Claude.',
			},
			{
				displayName: 'Honeypot Field',
				name: 'honeypot',
				type: 'string',
				default: '',
				description:
					"A hidden form field people can't see. If it has anything in it, a bot filled in the form and the lead is refused.",
			},
			maxTokensOption,
			modelOption,
			{
				displayName: 'Source',
				name: 'source',
				type: 'string',
				default: '',
				placeholder: 'website form',
				description: 'Where the lead came from, if that matters to your rules',
			},
			timeoutOption,
			{
				displayName: 'Use Built-in Spam Phrases',
				name: 'useBuiltInSpamPhrases',
				type: 'boolean',
				default: true,
				description:
					'Whether to refuse enquiries with phrases from mass-mailed pitches, such as "guest post" or "rank your website". Turn off if you sell those services.',
			},
		],
	},
];

export const replyFields: INodeProperties[] = [
	{
		displayName: 'Business Name',
		name: 'businessName',
		type: 'string',
		required: true,
		default: '',
		description: 'The business the reply comes from',
		displayOptions: { show: { resource: ['lead'], operation: ['draftReply'] } },
	},
	{
		displayName: 'Signed By',
		name: 'senderName',
		type: 'string',
		required: true,
		default: '',
		description: 'The person who will check and send the reply',
		displayOptions: { show: { resource: ['lead'], operation: ['draftReply'] } },
	},
	{
		displayName: 'Business Details',
		name: 'businessDetails',
		type: 'string',
		typeOptions: { rows: 6 },
		default: '',
		placeholder:
			'Garden offices from $14,000. We cover Buncombe and Madison counties. Builds take six weeks.',
		description:
			'Facts the reply may use, such as prices, area and lead times. Claude is told to invent nothing beyond these.',
		displayOptions: { show: { resource: ['lead'], operation: ['draftReply'] } },
	},
	{
		displayName: 'Missing Information',
		name: 'missingInfo',
		type: 'string',
		default: '={{ $json.leadScore.missingInfo }}',
		description:
			'What to ask the lead for: a list, or one item per line. The default reads it from a Score step before this one.',
		displayOptions: { show: { resource: ['lead'], operation: ['draftReply'] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['lead'], operation: ['draftReply'] } },
		options: [effortOption, maxTokensOption, modelOption, timeoutOption],
	},
];
