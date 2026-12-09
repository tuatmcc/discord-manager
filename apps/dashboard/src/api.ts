import { hc } from 'hono/client';
import type { ApiType } from '@worker/api/router';

/**
 * worker の API クライアント。
 *
 * `ApiType` は worker の `src/api/router.ts` から型だけを import しているので、
 * ルートを変えると dashboard 側が型エラーになる。
 *
 * 認証は Discord OAuth のセッション Cookie。同じ origin の `/api` で配っているので
 * `credentials: 'include'` だけで乗る。
 */
export const api = hc<ApiType>('/api', {
	init: { credentials: 'include' },
	fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
		const response = await fetch(input, init);
		const contentType = response.headers.get('content-type') ?? '';
		if (!contentType.includes('application/json')) {
			throw new Error(`JSON を期待したが ${response.status} で ${contentType || 'content-type なし'} が返った`);
		}
		return response;
	},
});
