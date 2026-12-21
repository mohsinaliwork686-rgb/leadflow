import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests: no network, no Docker, no key.
export default defineConfig({
	resolve: {
		// n8n loads the built node with require(), so tests use n8n-workflow's CommonJS build too.
		alias: [
			{
				find: /^n8n-workflow$/,
				replacement: fileURLToPath(
					new URL('./node_modules/n8n-workflow/dist/cjs/index.js', import.meta.url),
				),
			},
		],
	},
	test: {
		include: ['test/**/*.test.mts'],
		exclude: ['node_modules/**', 'dist/**'],
	},
});
