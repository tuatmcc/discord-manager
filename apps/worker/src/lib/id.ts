/** 汎用の短い ID。DO の主キーや custom_id のトークンに使う。 */
export function newId(prefix?: string): string {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
	return prefix ? `${prefix}_${id}` : id;
}
