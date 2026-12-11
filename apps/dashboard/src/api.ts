import { hc } from 'hono/client';
import type { ApiType, ApplyApiType, GuildsApiType } from '@worker/api/router';

/**
 * worker の API クライアント。
 *
 * `ApiType` は worker の `src/api/router.ts` から型だけを import しているので、
 * ルートを変えると dashboard 側が型エラーになる。
 *
 * 認証は Discord OAuth のセッション Cookie。同じ origin の `/api` で配っているので
 * `credentials: 'include'` だけで乗る。ギルドを指定する API は `/api/g/:guildId` の下にある。
 */
async function fetchJson(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const response = await fetch(input, init);
	const contentType = response.headers.get('content-type') ?? '';
	if (!contentType.includes('application/json')) {
		throw new Error(`JSON を期待したが ${response.status} で ${contentType || 'content-type なし'} が返った`);
	}
	return response;
}

const options = { init: { credentials: 'include' } as const, fetch: fetchJson };

/** 管理できるギルドの一覧（ギルドを選ぶ前の画面で使う）。 */
export const guildsApi = hc<GuildsApiType>('/api', options);

export const applyApi = hc<ApplyApiType>('/api/apply', options).index;

/** 選んだギルドに閉じた API。 */
export function guildApi(guildId: string) {
	return hc<ApiType>(`/api/g/${encodeURIComponent(guildId)}`, options);
}
