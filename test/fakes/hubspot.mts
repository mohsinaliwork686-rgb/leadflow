// A fake HubSpot CRM with the calls the workflows make, on API version 2026-09. It keeps contacts, deals, deal
// properties and deal-contact links in memory, and behaves the way HubSpot documents the parts that matter here:
// - contacts batch upsert with idProperty "email" creates a contact or updates the one with that email;
// - reading or updating a deal by a unique property (?idProperty=...) finds exactly that deal, or 404s;
// - a property with hasUniqueValue rejects a second record with the same value;
// - unknown properties are rejected, so the setup workflow has to run first;
// - the default association is safe to repeat.
// Error bodies follow HubSpot's {status, message, category} shape. Where its docs don't give a status code, the
// fake picks one (409 for a duplicate).

import { type FakeServer, type RecordedRequest, startFake } from './server.mts';

const VERSION = '2026-09';
const DEAL_BUILT_INS = ['dealname', 'pipeline', 'dealstage', 'amount', 'closedate', 'description'];
const CONTACT_PROPERTIES = ['email', 'firstname', 'lastname', 'company', 'phone', 'website'];

export interface CrmRecord {
	id: string;
	properties: Record<string, string>;
	createdAt: string;
	updatedAt: string;
	archived: false;
}

export interface PropertyDefinition {
	name: string;
	label: string;
	type: string;
	fieldType: string;
	groupName: string;
	hasUniqueValue: boolean;
}

export interface FakeHubSpot extends FakeServer {
	contacts: Map<string, CrmRecord>;
	deals: Map<string, CrmRecord>;
	dealProperties: Map<string, PropertyDefinition>;
	/** "dealId->contactId" */
	links: Set<string>;
}

export async function startFakeHubSpot(options: {
	token: string;
	host?: string;
}): Promise<FakeHubSpot> {
	const contacts = new Map<string, CrmRecord>();
	const deals = new Map<string, CrmRecord>();
	const dealProperties = new Map<string, PropertyDefinition>();
	const links = new Set<string>();
	let nextId = 1001;
	const now = () => new Date().toISOString();

	const error = (status: number, category: string, message: string) => ({
		status,
		body: {
			status: 'error',
			category,
			message,
			correlationId: '00000000-0000-4000-8000-000000000000',
		},
	});
	const notFound = () => error(404, 'OBJECT_NOT_FOUND', 'resource not found');

	const knownDealProperty = (name: string) =>
		DEAL_BUILT_INS.includes(name) || dealProperties.has(name);

	const badProperties = (properties: Record<string, unknown>, known: (name: string) => boolean) => {
		const unknown = Object.keys(properties).filter((name) => !known(name));
		return unknown.length === 0
			? undefined
			: error(
					400,
					'VALIDATION_ERROR',
					`Property values were not valid: ${unknown.join(', ')} does not exist`,
				);
	};

	const asStrings = (properties: unknown): Record<string, string> => {
		const out: Record<string, string> = {};
		if (typeof properties === 'object' && properties !== null) {
			for (const [key, value] of Object.entries(properties)) out[key] = String(value ?? '');
		}
		return out;
	};

	const findDeal = (key: string, idProperty: string | null) => {
		if (idProperty === null || idProperty === 'hs_object_id') return deals.get(key);
		return [...deals.values()].find((deal) => deal.properties[idProperty] === key);
	};

	const uniqueClash = (properties: Record<string, string>, exceptId?: string) => {
		for (const definition of dealProperties.values()) {
			if (!definition.hasUniqueValue) continue;
			const value = properties[definition.name];
			if (value === undefined || value === '') continue;
			const other = [...deals.values()].find(
				(deal) => deal.id !== exceptId && deal.properties[definition.name] === value,
			);
			if (other) {
				return error(
					409,
					'CONFLICT',
					`A deal with ${definition.name} "${value}" already exists (id ${other.id}).`,
				);
			}
		}
		return undefined;
	};

	const handler = (request: RecordedRequest) => {
		if (request.headers.authorization !== `Bearer ${options.token}`) {
			return error(401, 'INVALID_AUTHENTICATION', 'Authentication credentials not found.');
		}
		const { method, path } = request;
		const body = (
			typeof request.body === 'object' && request.body !== null ? request.body : {}
		) as Record<string, unknown>;
		let match: RegExpMatchArray | null;

		// Contacts
		if (method === 'POST' && path === `/crm/objects/${VERSION}/contacts/batch/upsert`) {
			const inputs = Array.isArray(body.inputs)
				? (body.inputs as Array<Record<string, unknown>>)
				: [];
			const results = [];
			for (const input of inputs) {
				if (input.idProperty !== 'email' || typeof input.id !== 'string') {
					return error(400, 'VALIDATION_ERROR', 'Each input needs id and idProperty "email".');
				}
				const properties = asStrings(input.properties);
				const invalid = badProperties(properties, (name) => CONTACT_PROPERTIES.includes(name));
				if (invalid) return invalid;
				const email = input.id.toLowerCase();
				const existing = [...contacts.values()].find(
					(contact) => contact.properties.email === email,
				);
				if (existing) {
					Object.assign(existing.properties, properties, { email });
					existing.updatedAt = now();
					results.push({ ...existing, new: false });
				} else {
					const created: CrmRecord = {
						id: String(nextId++),
						properties: { ...properties, email },
						createdAt: now(),
						updatedAt: now(),
						archived: false,
					};
					contacts.set(created.id, created);
					results.push({ ...created, new: true });
				}
			}
			return {
				status: 200,
				body: { status: 'COMPLETE', results, startedAt: now(), completedAt: now() },
			};
		}
		if (method === 'POST' && path === `/crm/objects/${VERSION}/contacts`) {
			const properties = asStrings(body.properties);
			const email = (properties.email ?? '').toLowerCase();
			if ([...contacts.values()].some((contact) => contact.properties.email === email)) {
				return error(409, 'CONFLICT', `Contact already exists. Existing ID: ${email}`);
			}
			const created: CrmRecord = {
				id: String(nextId++),
				properties: { ...properties, email },
				createdAt: now(),
				updatedAt: now(),
				archived: false,
			};
			contacts.set(created.id, created);
			return { status: 201, body: created };
		}

		// Deals
		if (method === 'POST' && path === `/crm/objects/${VERSION}/0-3`) {
			const properties = asStrings(body.properties);
			const invalid = badProperties(properties, knownDealProperty);
			if (invalid) return invalid;
			for (const required of ['dealname', 'pipeline', 'dealstage']) {
				if (!properties[required])
					return error(400, 'VALIDATION_ERROR', `${required} is required.`);
			}
			const clash = uniqueClash(properties);
			if (clash) return clash;
			const created: CrmRecord = {
				id: String(nextId++),
				properties,
				createdAt: now(),
				updatedAt: now(),
				archived: false,
			};
			deals.set(created.id, created);
			return { status: 201, body: created };
		}
		if ((match = path.match(new RegExp(`^/crm/objects/${VERSION}/0-3/([^/]+)$`)))) {
			const key = decodeURIComponent(match[1]);
			const idProperty = request.query.get('idProperty');
			if (idProperty !== null && idProperty !== 'hs_object_id') {
				const definition = dealProperties.get(idProperty);
				if (!definition?.hasUniqueValue) {
					return error(400, 'VALIDATION_ERROR', `${idProperty} is not a unique property of deals.`);
				}
			}
			const deal = findDeal(key, idProperty);
			if (!deal) return notFound();
			if (method === 'GET') return { status: 200, body: deal };
			if (method === 'PATCH') {
				const properties = asStrings(body.properties);
				const invalid = badProperties(properties, knownDealProperty);
				if (invalid) return invalid;
				const clash = uniqueClash(properties, deal.id);
				if (clash) return clash;
				Object.assign(deal.properties, properties);
				deal.updatedAt = now();
				return { status: 200, body: deal };
			}
		}
		if (
			method === 'PUT' &&
			(match = path.match(
				new RegExp(`^/crm/objects/${VERSION}/0-3/([^/]+)/associations/default/0-1/([^/]+)$`),
			))
		) {
			const [, dealId, contactId] = match;
			if (!deals.has(dealId) || !contacts.has(contactId)) return notFound();
			links.add(`${dealId}->${contactId}`);
			return {
				status: 200,
				body: {
					status: 'COMPLETE',
					results: [
						{
							from: { id: dealId },
							to: { id: contactId },
							associationSpec: { associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 },
						},
					],
					startedAt: now(),
					completedAt: now(),
				},
			};
		}

		// Deal properties
		if (method === 'POST' && path === `/crm/properties/${VERSION}/0-3`) {
			for (const required of ['name', 'label', 'type', 'fieldType', 'groupName']) {
				if (typeof body[required] !== 'string' || body[required] === '') {
					return error(400, 'VALIDATION_ERROR', `${required} is required.`);
				}
			}
			const name = body.name as string;
			if (knownDealProperty(name)) {
				return error(409, 'OBJECT_ALREADY_EXISTS', `A property named ${name} already exists.`);
			}
			const definition: PropertyDefinition = {
				name,
				label: body.label as string,
				type: body.type as string,
				fieldType: body.fieldType as string,
				groupName: body.groupName as string,
				hasUniqueValue: body.hasUniqueValue === true,
			};
			dealProperties.set(name, definition);
			return { status: 201, body: definition };
		}

		return notFound();
	};

	const server = await startFake(handler, options.host);
	return { ...server, contacts, deals, dealProperties, links };
}
