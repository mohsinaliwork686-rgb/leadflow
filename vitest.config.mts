import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests: no network, no Docker, no key. The n8n-in-Docker tests have their own config, vitest.n8n.config.mts.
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
		exclude: ['test/n8n/**', 'node_modules/**', 'dist/**'],
	},
});
