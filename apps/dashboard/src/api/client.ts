import { hc } from 'hono/client';
import type { ApiType, ApplyApiType } from '@worker/api/router';

async function fetchJson(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const response = await fetch(input, init);
	const contentType = response.headers.get('content-type') ?? '';
	if (!contentType.includes('application/json')) {
		throw new Error(`JSON を期待しましたが、${response.status} で ${contentType || 'Content-Type なし'} が返されました`);
	}
	return response;
}

const options = { init: { credentials: 'include' } as const, fetch: fetchJson };

export const api = hc<ApiType>('/api', options);

export type ApiClient = typeof api;

export const applyApi = hc<ApplyApiType>('/api/apply', options).index;
