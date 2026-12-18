/**
 * Verificação da assinatura HMAC-SHA256 dos webhooks do notas.dev (Node.js 20+, zero dependências).
 *
 * Contrato oficial (https://notas.dev/docs#webhooks):
 *  - Header `X-Notas-Assinatura`: `t=<unix_segundos>,v1=<hex_hmac_sha256>`
 *  - Mensagem assinada: `${t}.${corpoCru}` usando o segredo `whsec_...` do webhook
 *  - Tolerância de replay recomendada: 300 segundos (5 minutos)
 *  - Header `X-Notas-Evento`: nota.autorizada | nota.rejeitada | nota.cancelada | dfe.* | webhook.teste
 *  - Header `X-Notas-Entrega`: ID único da entrega (igual ao `id` no JSON) para deduplicação
 *  - Responda 2xx em até 10 segundos (retries: 1m, 5m, 30m, 2h, 6h, 12h, 24h)
 *
 * Self-test local (sem abrir porta externa):
 *   node examples/webhook/verificar-hmac.mjs --self-test
 *
 * Subir receptor local:
 *   WEBHOOK_SECRET="whsec_seu_segredo" PORT=3000 node examples/webhook/verificar-hmac.mjs
 */

import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { pathToFileURL } from 'node:url';

const TOLERANCIA_SEGUNDOS = 300;
export const LIMITE_CORPO_BYTES = 1024 * 1024; // 1 MiB
export const TTL_ENTREGAS_MS = 24 * 60 * 60 * 1000; // 24 horas
export const MAX_ENTREGAS_EM_MEMORIA = 10_000;

/**
 * Confere o cabeçalho `X-Notas-Assinatura` sobre o corpo cru (raw string/UTF-8) da requisição.
 * Sempre leia o corpo ANTES de fazer `JSON.parse()` — reserializar o JSON quebra o HMAC.
 */
export function verificarAssinaturaNotasDev(segredo, cabecalho, corpoCru, agoraSegundos = Date.now() / 1000) {
	if (!segredo || typeof cabecalho !== 'string') return false;

	const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(cabecalho.trim());
	if (!match) return false;

	const [, t, v1] = match;
	if (Math.abs(agoraSegundos - Number(t)) > TOLERANCIA_SEGUNDOS) {
		return false;
	}

	const esperado = createHmac('sha256', segredo).update(`${t}.${corpoCru}`).digest('hex');
	if (v1.length !== esperado.length) return false;

	return timingSafeEqual(Buffer.from(v1, 'utf8'), Buffer.from(esperado, 'utf8'));
}

/**
 * Deduplicação em memória com expiração por TTL e teto LRU (para o exemplo local).
 * Em produção, persista os IDs de entrega (X-Notas-Entrega) no banco ou Redis com TTL.
 */
export class RegistroEntregas {
	constructor({ ttlMs = TTL_ENTREGAS_MS, maxEntradas = MAX_ENTREGAS_EM_MEMORIA } = {}) {
		this.ttlMs = ttlMs;
		this.maxEntradas = maxEntradas;
		this.mapa = new Map();
	}

	limparExpiradas(agoraMs = Date.now()) {
		for (const [id, expiraEm] of this.mapa) {
			if (expiraEm <= agoraMs) {
				this.mapa.delete(id);
			}
		}
	}

	jaProcessada(id, agoraMs = Date.now()) {
		const expiraEm = this.mapa.get(id);
		if (expiraEm === undefined) return false;
		if (expiraEm <= agoraMs) {
			this.mapa.delete(id);
			return false;
		}
		// Atualiza posição LRU no Map.
		this.mapa.delete(id);
		this.mapa.set(id, expiraEm);
		return true;
	}

	registrar(id, agoraMs = Date.now()) {
		this.limparExpiradas(agoraMs);
		if (this.mapa.has(id)) {
			this.mapa.delete(id);
		} else if (this.mapa.size >= this.maxEntradas) {
			const maisAntigo = this.mapa.keys().next().value;
			if (maisAntigo !== undefined) this.mapa.delete(maisAntigo);
		}
		this.mapa.set(id, agoraMs + this.ttlMs);
	}

	get size() {
		return this.mapa.size;
	}
}

/**
 * Lê o corpo da requisição aplicando teto de bytes tanto no `Content-Length` quanto no stream.
 */
export function lerCorpoLimitado(req, limiteBytes = LIMITE_CORPO_BYTES) {
	return new Promise((resolve, reject) => {
		const contentLengthHeader = req.headers['content-length'];
		if (contentLengthHeader !== undefined) {
			const contentLength = Number(contentLengthHeader);
			if (!Number.isFinite(contentLength) || contentLength < 0) {
				reject(Object.assign(new Error('content_length_invalido'), { statusCode: 400 }));
				return;
			}
			if (contentLength > limiteBytes) {
				req.resume();
				reject(Object.assign(new Error('payload_too_large'), { statusCode: 413 }));
				return;
			}
		}

		const chunks = [];
		let totalBytes = 0;
		let encerrado = false;

		req.on('data', (chunk) => {
			if (encerrado) return;
			totalBytes += chunk.length;
			if (totalBytes > limiteBytes) {
				encerrado = true;
				chunks.length = 0;
				req.pause();
				reject(Object.assign(new Error('payload_too_large'), { statusCode: 413 }));
				return;
			}
			chunks.push(chunk);
		});

		req.on('end', () => {
			if (encerrado) return;
			encerrado = true;
			resolve(Buffer.concat(chunks, totalBytes).toString('utf8'));
		});

		req.on('error', (err) => {
			if (encerrado) return;
			encerrado = true;
			reject(err);
		});
	});
}

function responderJson(res, status, corpo) {
	if (res.writableEnded) return;
	res.writeHead(status, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(corpo));
}

export function criarHandlerWebhook({
	segredo,
	limiteBytes = LIMITE_CORPO_BYTES,
	entregas = new RegistroEntregas(),
	onEvento,
	agoraSegundos = () => Date.now() / 1000,
}) {
	return async (req, res) => {
		if (req.method !== 'POST' || req.url !== '/webhooks/notas-dev') {
			responderJson(res, 404, { error: 'not_found' });
			return;
		}

		let corpoCru;
		try {
			corpoCru = await lerCorpoLimitado(req, limiteBytes);
		} catch (err) {
			const status = err?.statusCode === 413 ? 413 : 400;
			responderJson(res, status, { error: status === 413 ? 'payload_too_large' : 'corpo_invalido' });
			if (status === 413) req.destroy();
			return;
		}

		const assinatura = req.headers['x-notas-assinatura'];
		const evento = req.headers['x-notas-evento'];
		const entregaId = req.headers['x-notas-entrega'];

		if (!verificarAssinaturaNotasDev(segredo, assinatura, corpoCru, agoraSegundos())) {
			responderJson(res, 401, { error: 'assinatura_invalida' });
			return;
		}

		if (typeof entregaId === 'string' && entregas.jaProcessada(entregaId)) {
			// Entrega repetida (at-least-once): devolva 200 sem reprocessar.
			responderJson(res, 200, { ok: true, duplicada: true });
			return;
		}

		let payload;
		try {
			payload = JSON.parse(corpoCru);
			if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
				throw new Error('json_nao_objeto');
			}
		} catch {
			responderJson(res, 400, { error: 'json_invalido' });
			return;
		}

		if (typeof entregaId === 'string') entregas.registrar(entregaId);

		if (typeof onEvento === 'function') {
			onEvento({ evento, entregaId, payload });
		} else {
			console.log(`[webhook] evento=${evento} entrega=${entregaId} modo=${payload.modo ?? 'producao'}`);
			if (payload.nota) {
				console.log('  nota:', {
					nota_id: payload.nota.nota_id,
					status: payload.nota.status,
					nfse_numero: payload.nota.nfse_numero,
					valor: payload.nota.valor,
					erro: payload.nota.erro,
				});
			} else if (payload.documento) {
				console.log('  documento DF-e:', {
					id: payload.documento.id,
					tipo: payload.documento.tipo,
					status: payload.documento.status,
					chave: payload.documento.chave,
				});
			}
		}

		responderJson(res, 200, { ok: true });
	};
}

function enviarPostLocal(porta, caminho, { headers = {}, body = '', chunked = false }) {
	return new Promise((resolve, reject) => {
		const reqHeaders = { ...headers };
		if (chunked) {
			reqHeaders['Transfer-Encoding'] = 'chunked';
		} else if (!('Content-Length' in reqHeaders) && !('content-length' in reqHeaders)) {
			reqHeaders['Content-Length'] = Buffer.byteLength(body);
		}
		const req = httpRequest(
			{ host: '127.0.0.1', port: porta, path: caminho, method: 'POST', headers: reqHeaders },
			(res) => {
				const chunks = [];
				res.on('data', (c) => chunks.push(c));
				res.on('end', () => {
					const texto = Buffer.concat(chunks).toString('utf8');
					resolve({ status: res.statusCode, body: texto ? JSON.parse(texto) : null });
				});
			},
		);
		req.on('error', (err) => {
			// Quando o servidor devolve 413 e fecha o socket durante o envio grande, ainda pode gerar ECONNRESET.
			if (err.code === 'ECONNRESET' || err.code === 'EPIPE') return;
			reject(err);
		});
		if (chunked) {
			const metade = Math.ceil(body.length / 2);
			req.write(body.slice(0, metade));
			req.end(body.slice(metade));
		} else {
			req.end(body);
		}
	});
}

async function rodarSelfTest() {
	const segredo = 'whsec_exemplo_teste_local';
	const agora = Math.floor(Date.now() / 1000);
	const corpo = JSON.stringify({
		id: 'ent_3f9c000000000000',
		evento: 'nota.autorizada',
		criado_em: new Date(agora * 1000).toISOString(),
		nota: {
			nota_id: 1284,
			status: 'emitida',
			nfse_numero: '1284',
			chave_acesso: '35503082200000000000000000000000000000000000000000',
			erro: null,
			tomador_razao: 'Acme Digital LTDA',
			valor: '150.00',
			competencia: '2026-12',
			emitida_em: new Date(agora * 1000).toISOString(),
		},
	});

	const assinar = (txt, ts = agora) => {
		const v1 = createHmac('sha256', segredo).update(`${ts}.${txt}`).digest('hex');
		return `t=${ts},v1=${v1}`;
	};

	const headerValido = assinar(corpo, agora);
	const headerAntigo = assinar(corpo, agora - 600);

	assert.equal(verificarAssinaturaNotasDev(segredo, headerValido, corpo, agora), true);
	assert.equal(verificarAssinaturaNotasDev(segredo, headerValido, `${corpo} `, agora), false);
	assert.equal(verificarAssinaturaNotasDev(segredo, headerAntigo, corpo, agora), false);
	assert.equal(verificarAssinaturaNotasDev('whsec_outro', headerValido, corpo, agora), false);

	// Regressão G10-29: TTL + LRU em RegistroEntregas.
	const reg = new RegistroEntregas({ ttlMs: 1_000, maxEntradas: 2 });
	reg.registrar('ent_1', 100);
	reg.registrar('ent_2', 200);
	assert.equal(reg.jaProcessada('ent_1', 500), true); // promove ent_1 no LRU
	reg.registrar('ent_3', 600); // deve remover ent_2 (menos recente)
	assert.equal(reg.jaProcessada('ent_2', 700), false);
	assert.equal(reg.jaProcessada('ent_1', 700), true);
	assert.equal(reg.jaProcessada('ent_3', 700), true);
	assert.equal(reg.jaProcessada('ent_1', 1200), false); // expirada após TTL

	// Regressão G10-29: receptor HTTP com limite de corpo (Content-Length e chunked), JSON inválido -> 400, dedupe -> 200.
	const eventosRecebidos = [];
	const server = createServer(
		criarHandlerWebhook({
			segredo,
			limiteBytes: 512,
			onEvento: (ev) => eventosRecebidos.push(ev),
			agoraSegundos: () => agora,
		}),
	);
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address();

	try {
		const ok = await enviarPostLocal(port, '/webhooks/notas-dev', {
			headers: {
				'Content-Type': 'application/json',
				'X-Notas-Assinatura': headerValido,
				'X-Notas-Evento': 'nota.autorizada',
				'X-Notas-Entrega': 'ent_3f9c000000000000',
			},
			body: corpo,
		});
		assert.equal(ok.status, 200);
		assert.equal(ok.body.ok, true);
		assert.equal(eventosRecebidos.length, 1);

		const dup = await enviarPostLocal(port, '/webhooks/notas-dev', {
			headers: {
				'Content-Type': 'application/json',
				'X-Notas-Assinatura': headerValido,
				'X-Notas-Evento': 'nota.autorizada',
				'X-Notas-Entrega': 'ent_3f9c000000000000',
			},
			body: corpo,
		});
		assert.equal(dup.status, 200);
		assert.equal(dup.body.duplicada, true);
		assert.equal(eventosRecebidos.length, 1);

		// JSON inválido com HMAC válido não derruba o processo e retorna 400.
		const corpoQuebrado = '{json_invalido';
		const badJson = await enviarPostLocal(port, '/webhooks/notas-dev', {
			headers: {
				'Content-Type': 'application/json',
				'X-Notas-Assinatura': assinar(corpoQuebrado),
				'X-Notas-Evento': 'nota.autorizada',
				'X-Notas-Entrega': 'ent_json_quebrado',
			},
			body: corpoQuebrado,
		});
		assert.equal(badJson.status, 400);
		assert.equal(badJson.body.error, 'json_invalido');

		// Corpo acima do limite por Content-Length -> 413.
		const grande = 'a'.repeat(600);
		const bigCL = await enviarPostLocal(port, '/webhooks/notas-dev', {
			headers: {
				'Content-Type': 'application/json',
				'X-Notas-Assinatura': assinar(grande),
			},
			body: grande,
		});
		assert.equal(bigCL.status, 413);
		assert.equal(bigCL.body.error, 'payload_too_large');

		// Corpo acima do limite via chunked (sem Content-Length) -> 413.
		const bigChunked = await enviarPostLocal(port, '/webhooks/notas-dev', {
			headers: {
				'Content-Type': 'application/json',
				'X-Notas-Assinatura': assinar(grande),
			},
			body: grande,
			chunked: true,
		});
		assert.equal(bigChunked.status, 413);
		assert.equal(bigChunked.body.error, 'payload_too_large');
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}

	console.log(
		'Self-test OK: HMAC válido/inválido, limite de corpo (Content-Length e chunked -> 413), JSON inválido -> 400 e dedupe TTL/LRU.',
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (process.argv.includes('--self-test')) {
		await rodarSelfTest();
	} else {
		const SEGREDO = process.env.WEBHOOK_SECRET;
		const PORTA = Number(process.env.PORT || 3000);

		if (!SEGREDO) {
			console.error('Defina WEBHOOK_SECRET="whsec_..." ou rode com --self-test.');
			process.exit(1);
		}

		const server = createServer(criarHandlerWebhook({ segredo: SEGREDO }));

		server.listen(PORTA, '127.0.0.1', () => {
			console.log(`Receptor de webhooks notas.dev ouvindo em http://127.0.0.1:${PORTA}/webhooks/notas-dev`);
		});
	}
}
