/**
 * Receptor de webhooks do notas.dev para Next.js App Router (`app/api/webhooks/notas-dev/route.ts`).
 *
 * Usa apenas Web Crypto API (`crypto.subtle`) — compatível tanto com Node.js Runtime quanto com
 * Edge Runtime, sem nenhuma biblioteca externa.
 *
 * Pontos críticos:
 *  - Leia SEMPRE o corpo cru com `await request.text()` ANTES de chamar `JSON.parse()`.
 *  - Valide a janela de 300 segundos para impedir replay attacks.
 *  - Deduplique usando o header `X-Notas-Entrega` (entrega at-least-once).
 *  - Responda 2xx em até 10 segundos (enfileire downloads de PDF/e-mail em background).
 *
 * Self-test local com Node 22+:
 *   node --experimental-strip-types examples/webhook/nextjs-app-router-route.ts --self-test
 */

const TOLERANCIA_SEGUNDOS = 300;

function hexParaBytes(hex: string): Uint8Array | null {
	if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) {
		out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

function comparacaoTempoConstante(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a[i] ^ b[i];
	}
	return diff === 0;
}

export async function verificarAssinaturaWebCrypto(
	segredo: string,
	cabecalho: string | null,
	corpoCru: string,
	agoraSegundos = Date.now() / 1000,
): Promise<boolean> {
	if (!segredo || !cabecalho) return false;
	const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(cabecalho.trim());
	if (!match) return false;

	const [, t, v1Hex] = match;
	if (Math.abs(agoraSegundos - Number(t)) > TOLERANCIA_SEGUNDOS) return false;

	const recebida = hexParaBytes(v1Hex);
	if (!recebida) return false;

	const enc = new TextEncoder();
	const chave = await crypto.subtle.importKey(
		'raw',
		enc.encode(segredo),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	const esperada = new Uint8Array(await crypto.subtle.sign('HMAC', chave, enc.encode(`${t}.${corpoCru}`)));
	return comparacaoTempoConstante(recebida, esperada);
}

interface EventoNotasDev {
	id: string;
	evento: string;
	criado_em: string;
	modo?: 'teste';
	nota?: {
		nota_id: number;
		status: string;
		nfse_numero: string | null;
		chave_acesso: string | null;
		erro: string | null;
		valor: string | null;
	};
	documento?: {
		id: string;
		tipo: 'nfe' | 'nfce' | 'cte' | 'mdfe';
		status: string;
		chave: string | null;
		protocolo: string | null;
	};
}

/**
 * Handler padrão do Next.js App Router (`POST /api/webhooks/notas-dev`).
 * Copie este arquivo para `app/api/webhooks/notas-dev/route.ts`.
 */
export async function POST(request: Request): Promise<Response> {
	const segredo = process.env.NOTAS_WEBHOOK_SECRET || '';
	if (!segredo) {
		return Response.json({ error: 'webhook_nao_configurado' }, { status: 500 });
	}

	const corpoCru = await request.text();
	const assinatura = request.headers.get('x-notas-assinatura');
	const evento = request.headers.get('x-notas-evento') || '';
	const entregaId = request.headers.get('x-notas-entrega') || '';

	const valida = await verificarAssinaturaWebCrypto(segredo, assinatura, corpoCru);
	if (!valida) {
		return Response.json({ error: 'assinatura_invalida' }, { status: 401 });
	}

	const payload = JSON.parse(corpoCru) as EventoNotasDev;

	// Em produção, consulte seu banco/Redis por `entregaId` (UNIQUE) antes de processar:
	// if (await jaProcessou(entregaId)) return Response.json({ ok: true, duplicada: true });
	switch (evento) {
		case 'nota.autorizada':
			console.log(`[notas.dev] NFS-e autorizada: id=${payload.nota?.nota_id} num=${payload.nota?.nfse_numero}`);
			break;
		case 'nota.rejeitada':
			console.warn(`[notas.dev] NFS-e rejeitada: id=${payload.nota?.nota_id} erro=${payload.nota?.erro}`);
			break;
		case 'nota.cancelada':
			console.log(`[notas.dev] NFS-e cancelada: id=${payload.nota?.nota_id}`);
			break;
		case 'dfe.autorizada':
		case 'dfe.rejeitada':
		case 'dfe.cancelada':
		case 'dfe.carta_correcao':
			console.log(`[notas.dev] DF-e (${evento}): id=${payload.documento?.id} status=${payload.documento?.status}`);
			break;
		case 'webhook.teste':
			console.log(`[notas.dev] Ping webhook.teste recebido (entrega=${entregaId})`);
			break;
		default:
			console.log(`[notas.dev] Evento recebido: ${evento} (entrega=${entregaId})`);
	}

	return Response.json({ ok: true });
}

if (typeof process !== 'undefined' && process.argv?.includes('--self-test')) {
	const segredo = 'whsec_nextjs_self_test';
	const agora = Math.floor(Date.now() / 1000);
	const corpo = JSON.stringify({
		id: 'ent_next000000000000000000000000000',
		evento: 'nota.autorizada',
		criado_em: new Date(agora * 1000).toISOString(),
		nota: { nota_id: 99, status: 'emitida', nfse_numero: '99', chave_acesso: null, erro: null, valor: '150.00' },
	});

	const assinar = async (ts: number, body: string): Promise<string> => {
		const enc = new TextEncoder();
		const k = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`${ts}.${body}`)));
		const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
		return `t=${ts},v1=${hex}`;
	};

	const valido = await assinar(agora, corpo);
	const antigo = await assinar(agora - 600, corpo);

	const ok =
		(await verificarAssinaturaWebCrypto(segredo, valido, corpo, agora)) &&
		!(await verificarAssinaturaWebCrypto(segredo, valido, `${corpo} `, agora)) &&
		!(await verificarAssinaturaWebCrypto(segredo, antigo, corpo, agora)) &&
		!(await verificarAssinaturaWebCrypto('whsec_outro', valido, corpo, agora));

	if (!ok) {
		console.error('Self-test Next.js WebCrypto falhou.');
		process.exit(1);
	}
	console.log('Self-test Next.js App Router (Web Crypto) OK.');
}
