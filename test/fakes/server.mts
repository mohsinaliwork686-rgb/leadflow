// A tiny HTTP server for fakes. Every request is recorded, so tests can check what was sent.

import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: IncomingMessage['headers'];
	body: unknown;
	/** The status the fake answered with. */
	status?: number;
}

export interface FakeResponse {
	status: number;
	body?: unknown;
	/** Defaults to JSON. */
	contentType?: string;
}

export type Handler = (request: RecordedRequest) => FakeResponse;

export interface FakeServer {
	/** For calls from this machine. */
	url: string;
	port: number;
	requests: RecordedRequest[];
	close: () => Promise<void>;
}

/**
 * Where fakes listen. n8n in Docker reaches the host as host.docker.internal: Docker Desktop forwards that to the
 * Mac's loopback, but on Linux it is the bridge gateway, so the fake has to listen on every interface there.
 */
export function fakeHost(): string {
	return process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1';
}

export async function startFake(handler: Handler, host = fakeHost()): Promise<FakeServer> {
	const requests: RecordedRequest[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			const raw = Buffer.concat(chunks).toString('utf8');
			let body: unknown = raw;
			if (raw !== '') {
				try {
					body = JSON.parse(raw);
				} catch {
					// keep the raw text
				}
			}
			const url = new URL(req.url ?? '/', 'http://fake');
			const recorded: RecordedRequest = {
				method: req.method ?? 'GET',
				path: url.pathname,
				query: url.searchParams,
				headers: req.headers,
				body,
			};
			requests.push(recorded);
			let response: FakeResponse;
			try {
				response = handler(recorded);
			} catch (error) {
				response = { status: 500, body: { message: String(error) } };
			}
			const contentType = response.contentType ?? 'application/json';
			const payload =
				response.body === undefined
					? ''
					: contentType === 'application/json'
						? JSON.stringify(response.body)
						: String(response.body);
			recorded.status = response.status;
			res.writeHead(response.status, { 'content-type': contentType });
			res.end(payload);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, host, resolve));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		port,
		requests,
		close: () =>
			new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			),
	};
}
