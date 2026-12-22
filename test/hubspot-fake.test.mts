// The fake HubSpot is what the n8n test checks the workflow against, so it gets its own tests: it must not be
// more forgiving than HubSpot about the things that cause duplicates.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type FakeHubSpot, startFakeHubSpot } from './fakes/hubspot.mts';

let hubspot: FakeHubSpot;
const TOKEN = 'test-hubspot-token';

beforeAll(async () => {
	hubspot = await startFakeHubSpot({ token: TOKEN, host: '127.0.0.1' });
});
afterAll(async () => {
	await hubspot.close();
});

async function call(method: string, path: string, body?: unknown, token = TOKEN) {
	const response = await fetch(`${hubspot.url}${path}`, {
		method,
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return { status: response.status, body: (await response.json()) as Record<string, any> };
}

const upsert = (email: string, properties: Record<string, string>) =>
	call('POST', '/crm/objects/2026-09/contacts/batch/upsert', {
		inputs: [{ id: email, idProperty: 'email', properties: { email, ...properties } }],
	});

describe('fake HubSpot', () => {
	it('rejects a request without the service key', async () => {
		const result = await call('GET', '/crm/objects/2026-09/0-3/1', undefined, 'wrong');
		expect(result.status).toBe(401);
		expect(result.body.category).toBe('INVALID_AUTHENTICATION');
	});

	it('upserts contacts by email: the second call updates the first contact', async () => {
		const first = await upsert('ada@example.com', { firstname: 'Ada' });
		const second = await upsert('ADA@example.com', { firstname: 'Ada', company: 'Example Ltd' });
		expect(first.body.results[0].new).toBe(true);
		expect(second.body.results[0].new).toBe(false);
		expect(second.body.results[0].id).toBe(first.body.results[0].id);
		expect(hubspot.contacts.size).toBe(1);
		expect(hubspot.contacts.get(first.body.results[0].id)?.properties.company).toBe('Example Ltd');
	});

	it('refuses a plain create for an email it already has', async () => {
		const result = await call('POST', '/crm/objects/2026-09/contacts', {
			properties: { email: 'ada@example.com' },
		});
		expect(result.status).toBe(409);
		expect(hubspot.contacts.size).toBe(1);
	});

	it('rejects leadflow properties until they are created', async () => {
		const result = await call('POST', '/crm/objects/2026-09/0-3', {
			properties: {
				dealname: 'x',
				pipeline: 'default',
				dealstage: 'appointmentscheduled',
				leadflow_key: 'a',
			},
		});
		expect(result.status).toBe(400);
		expect(result.body.message).toContain('leadflow_key does not exist');
		const read = await call('GET', '/crm/objects/2026-09/0-3/a?idProperty=leadflow_key');
		expect(read.status).toBe(400);
	});

	it('keeps a unique property unique, and reads and updates by it', async () => {
		const created = await call('POST', '/crm/properties/2026-09/0-3', {
			name: 'leadflow_key',
			label: 'Leadflow key',
			type: 'string',
			fieldType: 'text',
			groupName: 'dealinformation',
			hasUniqueValue: true,
		});
		expect(created.status).toBe(201);
		const again = await call('POST', '/crm/properties/2026-09/0-3', created.body);
		expect(again.status).toBe(409);

		const deal = {
			dealname: 'Ada',
			pipeline: 'default',
			dealstage: 'appointmentscheduled',
			leadflow_key: 'ada@example.com',
		};
		const first = await call('POST', '/crm/objects/2026-09/0-3', { properties: deal });
		expect(first.status).toBe(201);
		const duplicate = await call('POST', '/crm/objects/2026-09/0-3', { properties: deal });
		expect(duplicate.status).toBe(409);
		expect(hubspot.deals.size).toBe(1);

		const byKey = await call(
			'GET',
			`/crm/objects/2026-09/0-3/${encodeURIComponent('ada@example.com')}?idProperty=leadflow_key`,
		);
		expect(byKey.status).toBe(200);
		expect(byKey.body.id).toBe(first.body.id);
		const missing = await call(
			'GET',
			'/crm/objects/2026-09/0-3/nobody%40example.com?idProperty=leadflow_key',
		);
		expect(missing.status).toBe(404);

		const updated = await call('PATCH', `/crm/objects/2026-09/0-3/${first.body.id}`, {
			properties: { dealname: 'Ada, again' },
		});
		expect(updated.body.properties).toMatchObject({
			dealname: 'Ada, again',
			dealstage: 'appointmentscheduled',
		});
	});

	it('links a deal and a contact once, however often it is asked', async () => {
		const [contactId] = hubspot.contacts.keys();
		const [dealId] = hubspot.deals.keys();
		const path = `/crm/objects/2026-09/0-3/${dealId}/associations/default/0-1/${contactId}`;
		expect((await call('PUT', path)).status).toBe(200);
		expect((await call('PUT', path)).status).toBe(200);
		expect(hubspot.links.size).toBe(1);
		expect(
			(await call('PUT', `/crm/objects/2026-09/0-3/${dealId}/associations/default/0-1/999`)).status,
		).toBe(404);
	});
});
