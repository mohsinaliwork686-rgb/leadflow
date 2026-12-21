// The parts of the Claude Messages API the node uses, as the docs describe them (checked 20 December 2026):
// https://platform.claude.com/docs/en/api/messages/create
// https://platform.claude.com/docs/en/build-with-claude/structured-outputs

/** The latest API version. On it, temperature, top_p and top_k are rejected, so the node never sends them. */
export const ANTHROPIC_VERSION = '2026-10-21';
export const DEFAULT_BASE_URL = 'https://api.anthropic.com';
export const MESSAGES_PATH = '/v1/messages';
export const DEFAULT_MODEL = 'claude-haiku-5-5';

export type Effort = 'low' | 'medium' | 'high';

export interface JsonSchema {
	[key: string]: unknown;
}

export interface MessagesRequest {
	model: string;
	max_tokens: number;
	system: string;
	messages: Array<{ role: 'user'; content: string }>;
	output_config: {
		effort: Effort;
		format: { type: 'json_schema'; schema: JsonSchema };
	};
}

/** Sends one request and returns the parsed JSON body. The node passes n8n's helper; tests pass a fake. */
export type SendRequest = (request: MessagesRequest) => Promise<unknown>;

export interface Usage {
	inputTokens: number;
	outputTokens: number;
	cacheCreationInputTokens: number;
	cacheReadInputTokens: number;
}

export function messagesUrl(baseUrl: string): string {
	const base = (baseUrl.trim() === '' ? DEFAULT_BASE_URL : baseUrl.trim()).replace(/\/+$/, '');
	return `${base}${MESSAGES_PATH}`;
}
