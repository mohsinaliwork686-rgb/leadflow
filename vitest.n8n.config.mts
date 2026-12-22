import { defineConfig } from 'vitest/config';

// The workflows in a real n8n in Docker. Slow, so not part of `npm test`: run `npm run build && npm run test:n8n`.
export default defineConfig({
	test: {
		include: ['test/n8n/**/*.n8n.test.mts'],
		testTimeout: 300_000,
		hookTimeout: 400_000,
		fileParallelism: false,
	},
});
