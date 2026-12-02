export const MAX_TRADE_BODY_BYTES = 16_384;
export const MAX_IMPORT_BODY_BYTES = 1_000_000;

export function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      ...extraHeaders,
    },
  });
}

export type ParsedJsonBodyResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: 400 | 413; error: string };

export async function readBoundedJsonBody(
  request: Request,
  maxBytes = MAX_TRADE_BODY_BYTES,
): Promise<ParsedJsonBodyResult> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `請求內容過大（上限 ${maxBytes} 位元組）。`,
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, status: 400, error: '無法讀取請求內容。' };
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `請求內容過大（上限 ${maxBytes} 位元組）。`,
    };
  }

  if (!rawText.trim()) {
    return { ok: false, status: 400, error: '請求主體不可為空，請提供 JSON 物件。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, error: 'JSON 格式無效，無法解析。' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: '請求主體必須為 JSON 物件。' };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}
