const SIGNATURE_KEYS = new Set([
	'type',
	'properties',
	'required',
	'items',
	'enum',
	'const',
	'additionalProperties',
	'propertyNames',
	'anyOf',
	'oneOf',
	'allOf',
]);

function structuralSchema(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(structuralSchema);
	if (typeof value !== 'object' || value === null) return value;

	const result: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(value)) {
		if (key === 'properties' && typeof child === 'object' && child !== null) {
			result.properties = Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, structuralSchema(schema)]));
		} else if (SIGNATURE_KEYS.has(key)) {
			result[key] = structuralSchema(child);
		}
	}
	return result;
}

export function jsonSchemaSignature(schema: unknown): string {
	return JSON.stringify(structuralSchema(schema));
}
