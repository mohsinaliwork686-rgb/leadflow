// Responses shaped like the Messages API's, for tests. Nothing here calls Claude.

export function messageResponse(text: string, options: { thinkingFirst?: boolean } = {}) {
	const content: Array<Record<string, unknown>> = [];
	if (options.thinkingFirst) content.push({ type: 'thinking', thinking: '', signature: 'sig' });
	content.push({ type: 'text', text });
	return {
		id: 'msg_test',
		type: 'message',
		role: 'assistant',
		model: 'claude-haiku-5-5',
		content,
		stop_reason: 'end_turn',
		stop_details: null,
		usage: {
			input_tokens: 900,
			output_tokens: 120,
			cache_creation_input_tokens: 0,
			cache_read_input_tokens: 0,
		},
	};
}

export function scoreResponse(
	score: number,
	reasons = ['Fits the rules.'],
	missingInfo: string[] = [],
) {
	return messageResponse(JSON.stringify({ score, reasons, missing_info: missingInfo }));
}

export const RULES =
	'Hot: budget of $15,000 or more, in Buncombe County, wants it within three months.\nCold: outside the area.';

export function replyResponse(subject: string, body: string) {
	return messageResponse(JSON.stringify({ subject, body }));
}
