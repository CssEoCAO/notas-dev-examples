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
 * Self-test local (sem abrir porta):
 *   node examples/webhook/verificar-hmac.mjs --self-test
 *
 * Subir receptor local:
 *   WEBHOOK_SECRET="whsec_seu_segredo" PORT=3000 node examples/webhook/verificar-hmac.mjs
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const TOLERANCIA_SEGUNDOS = 300;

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

function rodarSelfTest() {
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

	const v1Valido = createHmac('sha256', segredo).update(`${agora}.${corpo}`).digest('hex');
	const headerValido = `t=${agora},v1=${v1Valido}`;
	const headerAntigo = `t=${agora - 600},v1=${createHmac('sha256', segredo).update(`${agora - 600}.${corpo}`).digest('hex')}`;

	const okValido = verificarAssinaturaNotasDev(segredo, headerValido, corpo, agora);
	const falhaCorpoAlterado = verificarAssinaturaNotasDev(segredo, headerValido, `${corpo} `, agora);
	const falhaReplayAntigo = verificarAssinaturaNotasDev(segredo, headerAntigo, corpo, agora);
	const falhaSegredoErrado = verificarAssinaturaNotasDev('whsec_outro', headerValido, corpo, agora);

	if (!okValido || falhaCorpoAlterado || falhaReplayAntigo || falhaSegredoErrado) {
		console.error('Self-test falhou:', {
			okValido,
			falhaCorpoAlterado,
			falhaReplayAntigo,
			falhaSegredoErrado,
		});
		process.exit(1);
	}
	console.log('Self-test OK: assinatura válida aceita; corpo alterado, replay > 300s e segredo incorreto rejeitados.');
}

if (process.argv.includes('--self-test')) {
	rodarSelfTest();
} else {
	const SEGREDO = process.env.WEBHOOK_SECRET;
	const PORTA = Number(process.env.PORT || 3000);

	if (!SEGREDO) {
		console.error('Defina WEBHOOK_SECRET="whsec_..." ou rode com --self-test.');
		process.exit(1);
	}

	// Em produção, persista os IDs de entrega (X-Notas-Entrega) no banco ou Redis para deduplicação.
	const entregasProcessadas = new Set();

	const server = createServer((req, res) => {
		if (req.method !== 'POST' || req.url !== '/webhooks/notas-dev') {
			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'not_found' }));
			return;
		}

		const chunks = [];
		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const corpoCru = Buffer.concat(chunks).toString('utf8');
			const assinatura = req.headers['x-notas-assinatura'];
			const evento = req.headers['x-notas-evento'];
			const entregaId = req.headers['x-notas-entrega'];

			if (!verificarAssinaturaNotasDev(SEGREDO, assinatura, corpoCru)) {
				res.writeHead(401, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ error: 'assinatura_invalida' }));
				return;
			}

			if (typeof entregaId === 'string' && entregasProcessadas.has(entregaId)) {
				// Entrega repetida (at-least-once): devolva 200 sem reprocessar.
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ ok: true, duplicada: true }));
				return;
			}

			const payload = JSON.parse(corpoCru);
			if (typeof entregaId === 'string') entregasProcessadas.add(entregaId);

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

			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ok: true }));
		});
	});

	server.listen(PORTA, '127.0.0.1', () => {
		console.log(`Receptor de webhooks notas.dev ouvindo em http://127.0.0.1:${PORTA}/webhooks/notas-dev`);
	});
}
