/**
 * Receptor de webhooks do notas.dev pronto para Cloudflare Workers (Web Crypto API, zero dependências).
 *
 * Recursos demonstrados:
 *  - Verificação HMAC-SHA256 com `crypto.subtle` + comparação em tempo constante + janela de 300s
 *  - Deduplicação idempotente opcional via KV (`ENTREGAS_KV`) usando `X-Notas-Entrega`
 *  - Uso de `ctx.waitUntil()` para responder HTTP 200 imediatamente (< 10s) enquanto baixa
 *    o DANFSe (PDF) ou atualiza seu ERP em segundo plano
 *
 * Secrets recomendados no Worker (`wrangler secret put`):
 *  - `NOTAS_WEBHOOK_SECRET` (segredo `whsec_...` devolvido no `POST /v1/webhooks`)
 *  - `NOTAS_API_KEY` (opcional, se quiser baixar o PDF/XML automaticamente em segundo plano)
 */

interface Env {
	NOTAS_WEBHOOK_SECRET: string;
	NOTAS_API_KEY?: string;
	// Opcional: vincule um KV Namespace para deduplicação persistente de `X-Notas-Entrega`.
	ENTREGAS_KV?: {
		get(key: string): Promise<string | null>;
		put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	};
}

interface WorkerExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
}

const TOLERANCIA_SEGUNDOS = 300;

function hexParaBytes(hex: string): Uint8Array | null {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

async function verificarAssinatura(
	segredo: string,
	cabecalho: string | null,
	corpoCru: string,
): Promise<boolean> {
	if (!segredo || !cabecalho) return false;
	const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(cabecalho.trim());
	if (!m) return false;

	const [, t, v1Hex] = m;
	if (Math.abs(Date.now() / 1000 - Number(t)) > TOLERANCIA_SEGUNDOS) return false;

	const recebida = hexParaBytes(v1Hex);
	if (!recebida) return false;

	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		enc.encode(segredo),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	const esperada = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${corpoCru}`)));
	if (recebida.length !== esperada.length) return false;

	let diff = 0;
	for (let i = 0; i < recebida.length; i++) diff |= recebida[i] ^ esperada[i];
	return diff === 0;
}

async function processarEmSegundoPlano(
	env: Env,
	evento: string,
	payload: Record<string, unknown>,
): Promise<void> {
	if (evento === 'nota.autorizada' && env.NOTAS_API_KEY) {
		const nota = payload.nota as { nota_id?: number } | undefined;
		if (!nota?.nota_id) return;

		// Exemplo: baixar o DANFSe (HTTP 200 direto de notas.dev) para salvar no R2 ou anexar em e-mail.
		const pdfRes = await fetch(`https://notas.dev/v1/notas/${nota.nota_id}/danfse`, {
			headers: { Authorization: `Bearer ${env.NOTAS_API_KEY}` },
		});
		console.log(`[worker] Download DANFSe nota=${nota.nota_id} http=${pdfRes.status}`);
	}
}

export default {
	async fetch(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response> {
		if (request.method !== 'POST') {
			return Response.json({ error: 'method_not_allowed' }, { status: 405 });
		}

		const corpoCru = await request.text();
		const assinatura = request.headers.get('x-notas-assinatura');
		const evento = request.headers.get('x-notas-evento') || '';
		const entregaId = request.headers.get('x-notas-entrega') || '';

		const valida = await verificarAssinatura(env.NOTAS_WEBHOOK_SECRET, assinatura, corpoCru);
		if (!valida) {
			return Response.json({ error: 'assinatura_invalida' }, { status: 401 });
		}

		if (entregaId && env.ENTREGAS_KV) {
			const jaVista = await env.ENTREGAS_KV.get(`entrega:${entregaId}`);
			if (jaVista) {
				return Response.json({ ok: true, duplicada: true });
			}
			await env.ENTREGAS_KV.put(`entrega:${entregaId}`, '1', { expirationTtl: 60 * 60 * 24 * 7 });
		}

		const payload = JSON.parse(corpoCru) as Record<string, unknown>;
		ctx.waitUntil(processarEmSegundoPlano(env, evento, payload));

		return Response.json({ ok: true });
	},
};
