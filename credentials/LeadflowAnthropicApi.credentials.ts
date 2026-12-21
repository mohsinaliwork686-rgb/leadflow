import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class LeadflowAnthropicApi implements ICredentialType {
	name = 'leadflowAnthropicApi';

	displayName = 'Leadflow Anthropic API';

	icon: Icon = { light: 'file:../icons/leadscore.svg', dark: 'file:../icons/leadscore.dark.svg' };

	documentationUrl = 'https://github.com/mohsinaliwork686-rgb/leadflow#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'A Claude API key from the Claude Console',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.anthropic.com',
			description:
				'Change only to send requests through a gateway or proxy that speaks the same API',
		},
	];

	// The docs give "Authorization: Bearer" as the way to send a key; x-api-key is the legacy header.
	// https://platform.claude.com/docs/en/manage-claude/api-keys
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// Listing models costs nothing and fails fast on a bad key.
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/v1/models',
			headers: { 'anthropic-version': '2026-10-21' },
		},
	};
}
