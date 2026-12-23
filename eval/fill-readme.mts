// Copies the numbers from eval/results/latest.json into README.md, between the leadflow:result-line and
// leadflow:results markers. Run it after eval/run.mts:  node eval/fill-readme.mts

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { fillReadme, type RunFile } from './report.mts';

const readmePath = fileURLToPath(new URL('../README.md', import.meta.url));
const resultsPath =
	process.argv[2] ?? fileURLToPath(new URL('./results/latest.json', import.meta.url));
const run = JSON.parse(readFileSync(resultsPath, 'utf8')) as RunFile;
if (run.stoppedEarly) {
	console.error(
		`fill-readme: that run stopped early (${run.stoppedEarly}); not copying partial numbers.`,
	);
	process.exit(1);
}
writeFileSync(readmePath, fillReadme(readFileSync(readmePath, 'utf8'), run));
console.log(`README.md updated from ${resultsPath}`);
