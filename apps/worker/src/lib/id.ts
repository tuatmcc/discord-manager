export function newId(prefix?: string): string {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
	return prefix ? `${prefix}_${id}` : id;
}
