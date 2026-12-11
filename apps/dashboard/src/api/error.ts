export class ApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

export function isAuthStatus(status: number): boolean {
	return status === 401 || status === 403;
}

export function isAuthError(error: unknown): boolean {
	return error instanceof ApiError && isAuthStatus(error.status);
}

export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export async function readBody(response: Response): Promise<Record<string, unknown>> {
	try {
		const body: unknown = await response.json();
		return body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

export function errorMessage(body: Record<string, unknown>, fallback: string, status: number): string {
	return typeof body.error === 'string' ? body.error : `${fallback}（${status}）`;
}

export async function readJson<T>(response: Response, fallback: string): Promise<T> {
	const body = await readBody(response);
	if (!response.ok) throw new ApiError(response.status, errorMessage(body, fallback, response.status));
	return body as T;
}
