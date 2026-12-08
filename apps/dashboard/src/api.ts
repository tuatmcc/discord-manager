import { hc } from 'hono/client';
import type { ApiType } from '@worker/api/router';

/**
 * worker の API クライアント。
 *
 * `ApiType` は worker の `src/api/router.ts` から型だけを import しているので、
 * ルートを変えると dashboard 側が型エラーになる。
 */
const token = import.meta.env.VITE_API_TOKEN;

export const api = hc<ApiType>(import.meta.env.VITE_API_BASE ?? '', {
	headers: token ? { authorization: `Bearer ${token}` } : {},
});
