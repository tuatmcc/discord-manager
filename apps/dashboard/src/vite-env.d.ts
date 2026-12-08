/// <reference types="vite/client" />

interface ImportMetaEnv {
	/** 開発中だけ使う共有トークン（本番は Discord OAuth のセッションに置き換える） */
	readonly VITE_API_TOKEN?: string;
	readonly VITE_API_BASE?: string;
}
