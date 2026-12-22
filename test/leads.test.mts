// The eval's labelled leads. They are made up, labelled by hand from eval/rules.md before any model run, and must
// stay clear of real people: reserved example domains and 555-01xx numbers only.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { toLead } from '../nodes/LeadScore/lib/lead';
import { screenLead } from '../nodes/LeadScore/lib/screen';

interface LabelledLead {
	id: string;
	label: 'hot' | 'warm' | 'cold' | 'refuse';
	why: string;
	lead: Record<string, string>;
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const rows = read('../eval/leads.jsonl')
	.split('\n')
	.filter((line) => line.trim() !== '')
	.map((line) => JSON.parse(line) as LabelledLead);

describe('eval/leads.jsonl', () => {
	it('has 100 leads with unique ids, a label and a reason for each', () => {
		expect(rows).toHaveLength(100);
		expect(new Set(rows.map((row) => row.id)).size).toBe(100);
		for (const row of rows) {
			expect(['hot', 'warm', 'cold', 'refuse']).toContain(row.label);
			expect(row.why.trim()).not.toBe('');
			expect(Object.keys(row).sort()).toEqual(['id', 'label', 'lead', 'why']);
		}
		const counts = Object.fromEntries(
			['hot', 'warm', 'cold', 'refuse'].map((label) => [
				label,
				rows.filter((row) => row.label === label).length,
			]),
		);
		expect(counts).toEqual({ hot: 25, warm: 30, cold: 33, refuse: 12 });
	});

	it('uses only reserved example domains and 555-01xx phone numbers', () => {
		for (const { lead } of rows) {
			expect(lead.email).toMatch(/^[a-z0-9.']+@example\.(com|org|net)$/);
			if (lead.phone !== undefined) expect(lead.phone).toMatch(/^828-555-01\d\d$/);
			for (const link of lead.message.match(/https?:\/\/\S+/g) ?? []) {
				expect(link).toMatch(/^https?:\/\/[a-z.]*example\.(com|org|net)\b/);
			}
		}
	});

	it('labels refuse exactly the leads the screen refuses, so only the others reach Claude', () => {
		for (const row of rows) {
			const refused = screenLead(toLead(row.lead)) !== null;
			expect({ id: row.id, refused }).toEqual({ id: row.id, refused: row.label === 'refuse' });
		}
	});
});

describe('eval/rules.md', () => {
	it('is the rules the scoring workflow ships with', () => {
		const workflow = JSON.parse(read('../workflows/leadflow-score-leads.json'));
		const settings = workflow.nodes.find(
			(node: { name: string }) => node.name === 'Lead and settings',
		);
		const rules = settings.parameters.assignments.assignments.find(
			(assignment: { name: string }) => assignment.name === 'businessRules',
		);
		expect(rules.value).toBe(read('../eval/rules.md').trim());
	});
});
