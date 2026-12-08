import { hc } from 'hono/client';
import type { ApiType } from '@worker/api/router';

/**
 * worker の API クライアント。
 *
 * `ApiType` は worker の `src/api/router.ts` から型だけを import しているので、
 * ルートを変えると dashboard 側が型エラーになる。
 *
 * 認証は Discord OAuth のセッション Cookie。同じ origin で配っているので
 * `credentials: 'include'` だけで乗る。
 */
export const api = hc<ApiType>(import.meta.env.VITE_API_BASE ?? '', {
	init: { credentials: 'include' },
});
