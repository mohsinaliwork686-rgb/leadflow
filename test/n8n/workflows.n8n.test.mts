// The workflows in a real n8n (Docker), against fake Claude, HubSpot and Slack servers on this machine.
// Run with `npm run build && npm run test:n8n`. Needs Docker; never calls Claude or HubSpot.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startFakeAnthropic, startFakeSlack } from '../fakes/anthropic.mts';
import { type FakeHubSpot, startFakeHubSpot } from '../fakes/hubspot.mts';
import type { FakeServer } from '../fakes/server.mts';
import {
	CONTAINER,
	cleanUp,
	docker,
	makeTempDir,
	n8n,
	n8nLogs,
	packPackage,
	removeN8n,
	startN8n,
	waitFor,
} from './n8n.mts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKFLOWS = join(ROOT, 'workflows');
const API_KEY = 'test-anthropic-key';
const HUBSPOT_TOKEN = 'test-hubspot-token';
const FROM_N8N = 'http://host.docker.internal';

interface WorkflowJson {
	id: string;
	name: string;
	nodes: Array<{
		name: string;
		type: string;
		typeVersion: number;
		parameters: Record<string, any>;
	}>;
}

let dir: string;
let n8nUrl: string;
let claude: FakeServer;
let hubspot: FakeHubSpot;
let slack: FakeServer;

/** The shipped workflows, pointed at the fakes the way a user points them at HubSpot and Slack. */
function workflowsForTest(): WorkflowJson[] {
	return readdirSync(WORKFLOWS)
		.filter((name) => name.endsWith('.json'))
		.map((name) => {
			const text = readFileSync(join(WORKFLOWS, name), 'utf8').replaceAll(
				'https://api.hubapi.com',
				`${FROM_N8N}:${hubspot.port}`,
			);
			const workflow = JSON.parse(text) as WorkflowJson;
			for (const node of workflow.nodes) {
				for (const assignment of node.parameters.assignments?.assignments ?? []) {
					if (assignment.name === 'slackWebhookUrl') {
						assignment.value = `${FROM_N8N}:${slack.port}/services/T000/B000/fake`;
					}
				}
			}
			return workflow;
		});
}

async function postLead(lead: Record<string, string>): Promise<Response> {
	return await fetch(`${n8nUrl}/webhook/leadflow/lead`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(lead),
	});
}

const draftsSaved = () =>
	hubspot.requests.filter(
		(request) =>
			request.method === 'PATCH' &&
			JSON.stringify(request.body).includes('leadflow_draft') &&
			!request.path.includes('associations'),
	).length;

const hotLead = {
	name: 'Robin Testcase',
	email: 'Robin.Testcase@example.com',
	phone: '828-555-0142',
	message: 'We want a garden office in Weaverville, budget $30,000, built within three months.',
};

beforeAll(async () => {
	if (!existsSync(join(ROOT, 'dist/nodes/LeadScore/LeadScore.node.js'))) {
		throw new Error('Build first: npm run build');
	}
	dir = makeTempDir();
	claude = await startFakeAnthropic({
		apiKey: API_KEY,
		score: (enquiry) => (enquiry.includes('$30,000') ? 88 : 25),
	});
	hubspot = await startFakeHubSpot({ token: HUBSPOT_TOKEN });
	slack = await startFakeSlack();

	const importDir = join(dir, 'import');
	mkdirSync(join(importDir, 'workflows'), { recursive: true });
	for (const workflow of workflowsForTest()) {
		writeFileSync(join(importDir, 'workflows', `${workflow.id}.json`), JSON.stringify(workflow));
	}
	writeFileSync(
		join(importDir, 'credentials.json'),
		JSON.stringify([
			{
				id: 'leadflowClaude01',
				name: 'Leadflow Anthropic API',
				type: 'leadflowAnthropicApi',
				data: { apiKey: API_KEY, baseUrl: `${FROM_N8N}:${claude.port}` },
			},
			{
				id: 'leadflowHubspot1',
				name: 'HubSpot service key',
				type: 'hubspotAppToken',
				data: { appToken: HUBSPOT_TOKEN },
			},
		]),
	);

	const packageDir = await packPackage(dir);
	n8nUrl = await startN8n(packageDir, importDir);
	await n8n(['import:credentials', '--input=/import/credentials.json']);
	await n8n(['import:workflow', '--separate', '--input=/import/workflows']);
}, 400_000);

afterEach(async (context) => {
	if (context.task.result?.state !== 'fail') return;
	// What the fakes saw, to find the step that failed.
	for (const [name, server] of Object.entries({ claude, hubspot, slack })) {
		console.log(
			`${name}:\n${server.requests.map((request) => `  ${request.status} ${request.method} ${request.path}`).join('\n')}`,
		);
	}
	console.log(await n8nLogs());
});

afterAll(async () => {
	if (n8nUrl === undefined) console.log(await n8nLogs());
	await removeN8n();
	await Promise.all([claude?.close(), hubspot?.close(), slack?.close()]);
	if (dir) cleanUp(dir);
});

describe('the workflows in n8n 2.49.9', () => {
	it('all three import, and n8n has every node type and version they use', async () => {
		const exported = JSON.parse(await n8n(['export:workflow', '--all'])) as WorkflowJson[];
		expect(exported.map((workflow) => workflow.id).sort()).toEqual([
			'leadflowEmail001',
			'leadflowScore001',
			'leadflowSetup001',
		]);

		const typesPath = (
			await docker([
				'exec',
				CONTAINER,
				'sh',
				'-c',
				'find /usr/local/lib/node_modules/n8n -path "*n8n-nodes-base/dist/types/nodes.json" | head -1',
			])
		).trim();
		const baseTypes = JSON.parse(
			await docker(['exec', CONTAINER, 'cat', typesPath], 60_000),
		) as Array<{
			name: string;
			version: number | number[];
		}>;
		const known = new Set(
			baseTypes.flatMap((type) =>
				[type.version].flat().map((version) => `n8n-nodes-base.${type.name}@${version}`),
			),
		);
		known.add('n8n-nodes-leadscore.leadScore@1');

		const used = exported.flatMap((workflow) =>
			workflow.nodes.map((node) => `${node.type}@${node.typeVersion}`),
		);
		expect(used.filter((type) => !known.has(type))).toEqual([]);
		expect(used).toContain('n8n-nodes-leadscore.leadScore@1');
	});

	it('the setup workflow creates the six deal properties, and running it again changes nothing', async () => {
		await n8n(['execute', '--id=leadflowSetup001'], 180_000);
		expect([...hubspot.dealProperties.keys()].sort()).toEqual([
			'leadflow_band',
			'leadflow_draft',
			'leadflow_key',
			'leadflow_missing',
			'leadflow_reasons',
			'leadflow_score',
		]);
		expect(hubspot.dealProperties.get('leadflow_key')?.hasUniqueValue).toBe(true);

		await n8n(['execute', '--id=leadflowSetup001'], 180_000);
		expect(hubspot.dealProperties.size).toBe(6);
	}, 400_000);

	it('the scoring workflow publishes, and an empty lead stops before Claude and HubSpot', async () => {
		await n8n(['publish:workflow', '--id=leadflowScore001']);
		// Publishing is picked up by the running n8n within seconds; until then the webhook is a 404.
		await waitFor(
			async () => (await postLead({ name: 'Nobody', message: '' })).status === 200,
			90_000,
			'the webhook',
		);
		await new Promise((resolve) => setTimeout(resolve, 3000));
		expect(claude.requests).toHaveLength(0);
		expect(hubspot.contacts.size).toBe(0);
	}, 120_000);

	it('a hot lead sent twice makes one contact, one deal and one link, with Slack and a draft each time', async () => {
		expect((await postLead(hotLead)).status).toBe(200);
		await waitFor(() => draftsSaved() === 1, 60_000, 'the first draft to be saved');
		expect((await postLead({ ...hotLead, company: 'Testcase Studio' })).status).toBe(200);
		await waitFor(() => draftsSaved() === 2, 60_000, 'the second draft to be saved');

		expect(hubspot.contacts.size).toBe(1);
		const [contact] = hubspot.contacts.values();
		expect(contact.properties).toMatchObject({
			email: 'robin.testcase@example.com',
			firstname: 'Robin',
			lastname: 'Testcase',
			company: 'Testcase Studio',
		});

		expect(hubspot.deals.size).toBe(1);
		const [deal] = hubspot.deals.values();
		expect(deal.properties).toMatchObject({
			leadflow_key: 'robin.testcase@example.com',
			leadflow_score: '88',
			leadflow_band: 'hot',
			dealstage: 'appointmentscheduled',
			pipeline: 'default',
		});
		expect(deal.properties.leadflow_draft).toMatch(/^Subject: Your garden room enquiry\n\nHello/);
		const creates = hubspot.requests.filter(
			(request) => request.method === 'POST' && request.path === '/crm/objects/2026-09/0-3',
		);
		expect(creates).toHaveLength(1);
		expect(hubspot.links).toEqual(new Set([`${deal.id}->${contact.id}`]));

		expect(slack.requests).toHaveLength(2);
		expect((slack.requests[0].body as { text: string }).text).toContain(
			'Hot lead (88): Robin Testcase',
		);
		// Score and Draft Reply, twice.
		expect(claude.requests).toHaveLength(4);
		expect(
			claude.requests.every((request) => request.headers.authorization === `Bearer ${API_KEY}`),
		).toBe(true);
	}, 150_000);

	it('a cold lead gets its own deal and no Slack message; spam reaches neither Claude nor HubSpot', async () => {
		const claudeBefore = claude.requests.length;
		await postLead({
			name: 'Spam Bot',
			email: 'offers@example.net',
			message: 'We noticed your website could rank higher. Guest post offers inside.',
		});
		await postLead({
			name: 'Casey Coldlead',
			email: 'casey@example.org',
			message: 'Do you build garden offices in Ohio? Just curious about prices.',
		});
		await waitFor(() => draftsSaved() === 3, 60_000, 'the cold lead draft to be saved');

		expect(hubspot.deals.size).toBe(2);
		const cold = [...hubspot.deals.values()].find(
			(deal) => deal.properties.leadflow_key === 'casey@example.org',
		);
		expect(cold?.properties).toMatchObject({ leadflow_band: 'cold', leadflow_score: '25' });
		expect(slack.requests).toHaveLength(2);
		expect(claude.requests.length - claudeBefore).toBe(2);
		expect(JSON.stringify(claude.requests)).not.toContain('Guest post');
		expect([...hubspot.contacts.values()].map((contact) => contact.properties.email)).not.toContain(
			'offers@example.net',
		);
	}, 120_000);
});
