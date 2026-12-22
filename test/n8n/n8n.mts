// Runs a clean n8n in Docker with this package installed the way Settings > Community nodes installs it: under
// ~/.n8n/nodes/node_modules, where n8n names the node n8n-nodes-leadscore.leadScore. One container, always named
// leadflow-n8n-test, removed at the end.

import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const CONTAINER = 'leadflow-n8n-test';
export const IMAGE = 'n8nio/n8n:2.49.9';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export async function docker(args: string[], timeout = 120_000): Promise<string> {
	try {
		const { stdout } = await run('docker', args, { timeout, maxBuffer: 64 * 1024 * 1024 });
		return stdout;
	} catch (error) {
		const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
		const output = `${stdout}\n${stderr}`.trim().split('\n').slice(-15).join('\n');
		throw new Error(`docker ${args.slice(0, 5).join(' ')} failed:\n${output}`);
	}
}

/**
 * `n8n <args>` inside the container, as the node user. A command that runs a workflow starts its own task broker,
 * so it gets a port the running n8n isn't using.
 */
export async function n8n(args: string[], timeout = 120_000): Promise<string> {
	return await docker(
		['exec', '-u', 'node', '-e', 'N8N_RUNNERS_BROKER_PORT=5690', CONTAINER, 'n8n', ...args],
		timeout,
	);
}

export function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'leadflow-n8n-'));
	// mkdtemp makes it private; n8n runs as another user inside the container and has to read what's mounted.
	chmodSync(dir, 0o755);
	return dir;
}

/** `npm pack` the built package and unpack it, as npm would install it. Needs `npm run build` first. */
export async function packPackage(dir: string): Promise<string> {
	const packDir = join(dir, 'pack');
	mkdirSync(packDir);
	await run('npm', ['pack', '--pack-destination', packDir, '--silent'], {
		cwd: ROOT,
		timeout: 120_000,
	});
	const [tarball] = readdirSync(packDir).filter((name) => name.endsWith('.tgz'));
	if (!tarball) throw new Error('npm pack made no tarball');
	await run('tar', ['-xzf', join(packDir, tarball), '-C', packDir]);
	return join(packDir, 'package');
}

export async function startN8n(packageDir: string, importDir: string): Promise<string> {
	await removeN8n();
	await docker([
		'run',
		'-d',
		'--name',
		CONTAINER,
		'-p',
		'127.0.0.1::5678',
		'--add-host',
		'host.docker.internal:host-gateway',
		'-v',
		`${packageDir}:/leadflow-package:ro`,
		'-v',
		`${importDir}:/import:ro`,
		'-e',
		'N8N_DIAGNOSTICS_ENABLED=false',
		'-e',
		'N8N_PERSONALIZATION_ENABLED=false',
		'-e',
		'GENERIC_TIMEZONE=UTC',
		'--entrypoint',
		'tini',
		IMAGE,
		'--',
		'sh',
		'-c',
		// n8n writes a package.json into ~/.n8n/nodes at start, so the package is copied in, not mounted there.
		'mkdir -p /home/node/.n8n/nodes/node_modules && cp -R /leadflow-package /home/node/.n8n/nodes/node_modules/n8n-nodes-leadscore && exec n8n',
	]);
	const port = (await docker(['port', CONTAINER, '5678/tcp'])).trim().split(':').pop();
	const url = `http://127.0.0.1:${port}`;
	// /healthz answers while n8n is still migrating its database, and a CLI command run then races the migrations.
	// /healthz/readiness waits for the database.
	await waitFor(
		async () => {
			const response = await fetch(`${url}/healthz/readiness`).catch(() => undefined);
			return response?.ok === true;
		},
		180_000,
		'n8n to be ready',
	);
	return url;
}

export async function removeN8n(): Promise<void> {
	await docker(['rm', '-f', CONTAINER]).catch(() => undefined);
}

export async function n8nLogs(): Promise<string> {
	const { stdout, stderr } = await run('docker', ['logs', '--tail', '80', CONTAINER]).catch(() => ({
		stdout: '',
		stderr: '',
	}));
	return `${stdout}${stderr}`;
}

export async function waitFor(
	check: () => boolean | Promise<boolean>,
	timeoutMs: number,
	what: string,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		if (await check()) return;
		if (Date.now() > deadline)
			throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}

export function cleanUp(dir: string): void {
	rmSync(dir, { recursive: true, force: true });
}
