import type { StoreApi } from './contract';

/** 単一サーバーぶんのデータを持つ Durable Object の名前。 */
const STORE_NAME = 'main';

export function getStore(env: Env): StoreApi {
	// cf の型生成では DO binding が共用体として推論される。実装クラスを参照せず、素の名前空間から契約の型を参照する。
	const namespace = env.STORE as DurableObjectNamespace;
	return namespace.get(namespace.idFromName(STORE_NAME)) as unknown as StoreApi;
}
