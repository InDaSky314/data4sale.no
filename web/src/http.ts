// API responses are data only: never rendered, framed or sniffed as HTML.
const API_HEADERS = {
	"Cache-Control": "no-store",
	"Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"Strict-Transport-Security": "max-age=31536000",
};

export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: API_HEADERS });
}

export function error(status: number, code: string, message: string): Response {
	return json({ error: { code, message } }, status);
}

export function clientKey(request: Request): string {
	return request.headers.get("CF-Connecting-IP") ?? "local";
}
