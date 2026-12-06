export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function error(status: number, code: string, message: string): Response {
	return json({ error: { code, message } }, status);
}

export function clientKey(request: Request): string {
	return request.headers.get("CF-Connecting-IP") ?? "local";
}
