// Static checks on the shipped workflows: they are JSON that a user imports, so mistakes here only show up in
// someone else's n8n. The n8n-in-Docker test runs them; these checks say why they are shaped the way they are.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface WorkflowNode {
	id: string;
	name: string;
	type: string;
	typeVersion: number;
	parameters: Record<string, any>;
	credentials?: Record<string, { id: string; name: string }>;
}

interface Workflow {
	id: string;
	name: string;
	nodes: WorkflowNode[];
	connections: Record<
		string,
		{ main: Array<Array<{ node: string; type: string; index: number }>> }
	>;
	settings: Record<string, unknown>;
}

const DIR = fileURLToPath(new URL('../workflows/', import.meta.url));
const files = readdirSync(DIR).filter((name) => name.endsWith('.json'));
const load = (name: string) => JSON.parse(readFileSync(join(DIR, name), 'utf8')) as Workflow;
const score = load('leadflow-score-leads.json');
const email = load('leadflow-email-inbox.json');
const setup = load('leadflow-hubspot-setup.json');
const byName = (workflow: Workflow, name: string) => {
	const node = workflow.nodes.find((candidate) => candidate.name === name);
	if (!node) throw new Error(`no node "${name}" in ${workflow.name}`);
	return node;
};
const strings = (value: unknown): string[] =>
	typeof value === 'string'
		? [value]
		: Array.isArray(value)
			? value.flatMap(strings)
			: typeof value === 'object' && value !== null
				? Object.values(value).flatMap(strings)
				: [];

describe('every workflow', () => {
	it('is the three expected files', () => {
		expect(files.sort()).toEqual([
			'leadflow-email-inbox.json',
			'leadflow-hubspot-setup.json',
			'leadflow-score-leads.json',
		]);
	});

	it.each(files)(
		'%s: unique names and ids, and every connection joins two of its nodes',
		(file) => {
			const workflow = load(file);
			const names = workflow.nodes.map((node) => node.name);
			expect(new Set(names).size).toBe(names.length);
			expect(new Set(workflow.nodes.map((node) => node.id)).size).toBe(names.length);
			expect(workflow.settings.executionOrder).toBe('v1');
			for (const [from, { main }] of Object.entries(workflow.connections)) {
				expect(names).toContain(from);
				for (const target of main.flat()) expect(names).toContain(target.node);
			}
		},
	);

	it.each(files)('%s: no secrets, only references to credentials', (file) => {
		const text = readFileSync(join(DIR, file), 'utf8');
		expect(text).not.toMatch(
			/Bearer [A-Za-z0-9]|sk-ant-|pat-[a-z]{2}\d?-|hooks\.slack\.com\/services\/T/,
		);
		for (const node of load(file).nodes) {
			for (const reference of Object.values(node.credentials ?? {})) {
				expect(Object.keys(reference).sort()).toEqual(['id', 'name']);
			}
		}
	});
});

describe('the scoring workflow', () => {
	const settingNames = byName(score, 'Lead and settings').parameters.assignments.assignments.map(
		(assignment: { name: string }) => assignment.name,
	);

	it('reads only settings the Lead and settings node has', () => {
		const used = new Set(
			strings(score.nodes).flatMap((text) =>
				[...text.matchAll(/\$\('Lead and settings'\)\.item\.json\.(\w+)/g)].map(
					(match) => match[1],
				),
			),
		);
		expect([...used].filter((name) => !settingNames.includes(name))).toEqual([]);
	});

	it('scores with the LeadScore node and drafts with it, and nothing is sent to the lead', () => {
		expect(byName(score, 'Score')).toMatchObject({
			type: 'n8n-nodes-leadscore.leadScore',
			parameters: { operation: 'score' },
		});
		expect(byName(score, 'Draft reply')).toMatchObject({
			type: 'n8n-nodes-leadscore.leadScore',
			parameters: { operation: 'draftReply' },
		});
		const types = score.nodes.map((node) => node.type);
		expect(types.filter((type) => /email|gmail|smtp|send/i.test(type))).toEqual([]);
	});

	it('writes contacts only by upsert on email', () => {
		const contactCalls = score.nodes.filter((node) =>
			strings(node.parameters.url).join().includes('/contacts'),
		);
		expect(
			contactCalls.map((node) => [node.parameters.method, node.parameters.url.split('}}').pop()]),
		).toEqual([['POST', '/crm/objects/2026-09/contacts/batch/upsert']]);
		expect(contactCalls[0].parameters.jsonBody).toContain("idProperty: 'email'");
	});

	it('creates a deal only when reading it by leadflow_key found none', () => {
		const find = byName(score, 'HubSpot: find deal');
		expect(find.parameters.queryParameters.parameters).toContainEqual({
			name: 'idProperty',
			value: 'leadflow_key',
		});
		expect(find.parameters.options.response.response).toEqual({
			fullResponse: true,
			neverError: true,
		});
		expect(score.connections['HubSpot: find deal'].main[0]).toEqual([
			{ node: 'Deal exists?', type: 'main', index: 0 },
		]);
		const [found, notFound] = score.connections['Deal exists?'].main;
		expect(found.map((target) => target.node)).toEqual(['HubSpot: update deal']);
		expect(notFound.map((target) => target.node)).toEqual(['HubSpot: create deal']);
		const createsDeal = score.nodes.filter(
			(node) => node.parameters.method === 'POST' && /\/0-3$/.test(String(node.parameters.url)),
		);
		expect(createsDeal.map((node) => node.name)).toEqual(['HubSpot: create deal']);
		expect(byName(score, 'HubSpot: create deal').parameters.jsonBody).toContain('leadflow_key:');
		// An update never moves the deal back to the first stage.
		expect(byName(score, 'HubSpot: update deal').parameters.jsonBody).not.toContain('dealstage');
	});

	it('stops refused leads and leads with no email before HubSpot', () => {
		const conditions = byName(score, 'Scored, with an email?').parameters.conditions.conditions;
		expect(conditions.map((condition: { leftValue: string }) => condition.leftValue)).toEqual([
			'={{ $json.leadScore.status }}',
			'={{ $json.email }}',
		]);
		expect(score.connections['Scored, with an email?'].main).toHaveLength(1);
	});

	it('writes only deal properties the setup workflow creates', () => {
		const created = JSON.parse(
			byName(setup, 'Deal properties').parameters.jsonOutput,
		).properties.map((property: { name: string }) => property.name);
		const written = new Set(
			strings(score.nodes).flatMap((text) => text.match(/leadflow_\w+/g) ?? []),
		);
		expect([...written].filter((name) => !created.includes(name))).toEqual([]);
	});
});

describe('the email workflow', () => {
	it('posts to the scoring webhook with the fields the scoring workflow reads', () => {
		const webhook = byName(score, 'Webhook').parameters.path;
		const settings = byName(email, 'Lead from email').parameters.assignments.assignments;
		const url = settings.find(
			(assignment: { name: string }) => assignment.name === 'webhookUrl',
		).value;
		expect(url).toMatch(new RegExp(`/webhook/${webhook}$`));
		const body = byName(email, 'Send to scoring').parameters.jsonBody;
		for (const field of ['name', 'email', 'message', 'source']) {
			expect(body).toContain(`${field}: $json.${field}`);
			expect(strings(byName(score, 'Lead and settings').parameters)).toContainEqual(
				expect.stringContaining(`$json.body.${field}`),
			);
		}
	});
});

describe('the setup workflow', () => {
	it('makes leadflow_key unique, which is what stops duplicate deals', () => {
		const properties = JSON.parse(
			byName(setup, 'Deal properties').parameters.jsonOutput,
		).properties;
		const key = properties.find((property: { name: string }) => property.name === 'leadflow_key');
		expect(key).toMatchObject({ type: 'string', fieldType: 'text', hasUniqueValue: true });
		for (const property of properties) {
			expect(property).toMatchObject({ groupName: 'dealinformation' });
			expect(property.name).toMatch(/^leadflow_/);
		}
	});

	it('carries on past properties that already exist', () => {
		expect(byName(setup, 'HubSpot: create property')).toMatchObject({
			onError: 'continueRegularOutput',
		});
	});
});
