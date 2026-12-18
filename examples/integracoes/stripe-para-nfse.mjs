/**
 * Automação completa: Webhook do Stripe (`invoice.paid`) -> Emissão automática de NFS-e no notas.dev.
 *
 * Zero dependências externas (Node.js 20+).
 *
 * Boas práticas fiscais demonstradas:
 *  1. Valida a assinatura `Stripe-Signature` (`t=...,v1=...`) sobre o corpo cru antes do `JSON.parse()`
 *  2. Usa `stripe-inv-${invoice.id}` como `Idempotency-Key` no notas.dev: se o Stripe reenviar o
 *     mesmo webhook por timeout ou retry, o notas.dev devolve a mesma nota sem nunca duplicar!
 *  3. Converte `amount_paid` (centavos) para string decimal em reais (`"199.00"`)
 *  4. Extrai CPF/CNPJ do cliente de `customer_tax_ids` (`br_cnpj`/`br_cpf`) ou `metadata.documento`;
 *     quando ausente, pode emitir como `tomador_tipo: "nao_identificado"` (ou enfileirar revisão)
 *
 * Self-test local (sem abrir porta e sem chamar API externa):
 *   node examples/integracoes/stripe-para-nfse.mjs --self-test
 *
 * Subir receptor local:
 *   STRIPE_WEBHOOK_SECRET="whsec_stripe_..." \
 *   NOTAS_API_KEY="nmcp_test_sua_chave" \
 *   PORT=3001 node examples/integracoes/stripe-para-nfse.mjs
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const TOLERANCIA_STRIPE_SEGUNDOS = 300;

export function verificarAssinaturaStripe(segredo, cabecalho, corpoCru, agoraSegundos = Date.now() / 1000) {
	if (!segredo || typeof cabecalho !== 'string') return false;

	let timestamp = '';
	const assinaturasV1 = [];
	for (const parte of cabecalho.split(',')) {
		const [chave, valor] = parte.split('=');
		if (chave?.trim() === 't' && valor) timestamp = valor.trim();
		if (chave?.trim() === 'v1' && valor) assinaturasV1.push(valor.trim());
	}

	if (!/^\d+$/.test(timestamp) || assinaturasV1.length === 0) return false;
	if (Math.abs(agoraSegundos - Number(timestamp)) > TOLERANCIA_STRIPE_SEGUNDOS) return false;

	const esperado = createHmac('sha256', segredo).update(`${timestamp}.${corpoCru}`).digest('hex');
	const esperadoBuf = Buffer.from(esperado, 'utf8');

	return assinaturasV1.some((v1) => {
		const v1Buf = Buffer.from(v1, 'utf8');
		return v1Buf.length === esperadoBuf.length && timingSafeEqual(v1Buf, esperadoBuf);
	});
}

/**
 * Converte um objeto `invoice` do evento `invoice.paid` do Stripe no payload exato do `POST /v1/notas`.
 */
export function montarPayloadNfseDeStripeInvoice(invoice) {
	const valorCentavos = Number(invoice.amount_paid ?? 0);
	if (!Number.isFinite(valorCentavos) || valorCentavos <= 0) {
		return null; // Fatura gratuita (R$ 0,00) não gera NFS-e.
	}

	const moeda = String(invoice.currency || 'brl').toLowerCase();
	if (moeda !== 'brl') {
		throw new Error(`Fatura em moeda ${moeda.toUpperCase()}: trate câmbio/exportação antes de emitir em BRL.`);
	}

	const taxIdBr = (invoice.customer_tax_ids || []).find(
		(t) => t?.type === 'br_cnpj' || t?.type === 'br_cpf',
	);
	const docBruto = taxIdBr?.value || invoice.metadata?.cpf_cnpj || '';
	const docLimpo = String(docBruto).replace(/\D/g, '');
	const razao = String(invoice.customer_name || invoice.customer_email || '').trim();

	const dataPagamento = new Date((invoice.status_transitions?.paid_at || Math.floor(Date.now() / 1000)) * 1000);
	const competencia = `${dataPagamento.getUTCFullYear()}-${String(dataPagamento.getUTCMonth() + 1).padStart(2, '0')}`;
	const descricaoLinha = invoice.lines?.data?.[0]?.description || 'Assinatura de software';
	const numeroFatura = invoice.number || invoice.id;

	const base = {
		valor: (valorCentavos / 100).toFixed(2),
		competencia,
		discriminacao: `${descricaoLinha} — Fatura Stripe ${numeroFatura}`,
	};

	if ((docLimpo.length === 11 || docLimpo.length === 14) && razao) {
		return {
			...base,
			tomador_doc: docLimpo,
			tomador_razao: razao,
		};
	}

	// Sem CPF/CNPJ do tomador: emite explicitamente como não identificado (ou opte por pausar para revisão).
	return {
		...base,
		tomador_tipo: 'nao_identificado',
	};
}

async function emitirNoNotasDev({ baseUrl, apiKey, empresaId, idempotencyKey, payload }) {
	const res = await fetch(`${baseUrl}/notas`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json',
			'Idempotency-Key': idempotencyKey,
			...(empresaId ? { 'X-Empresa-Id': empresaId } : {}),
		},
		body: JSON.stringify(payload),
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`notas.dev HTTP ${res.status} (${dados.error}): ${dados.detail}`);
	}
	return {
		nota: dados.nota,
		replayed: res.headers.get('idempotency-replayed') === 'true',
	};
}

function rodarSelfTest() {
	const segredo = 'whsec_stripe_teste_local';
	const agora = Math.floor(Date.now() / 1000);
	const evento = {
		id: 'evt_1test00000000000000000',
		type: 'invoice.paid',
		data: {
			object: {
				id: 'in_1QabcXYZ123456789',
				number: 'INV-2026-0042',
				currency: 'brl',
				amount_paid: 19900,
				customer_name: 'Acme Digital LTDA',
				customer_tax_ids: [{ type: 'br_cnpj', value: '11.222.333/0001-81' }],
				status_transitions: { paid_at: agora },
				lines: { data: [{ description: 'Plano Pro Mensal' }] },
			},
		},
	};
	const corpo = JSON.stringify(evento);
	const sig = createHmac('sha256', segredo).update(`${agora}.${corpo}`).digest('hex');
	const header = `t=${agora},v1=${sig}`;

	const sigOk =
		verificarAssinaturaStripe(segredo, header, corpo, agora) &&
		!verificarAssinaturaStripe(segredo, header, `${corpo} `, agora) &&
		!verificarAssinaturaStripe('whsec_outro', header, corpo, agora);

	const payload = montarPayloadNfseDeStripeInvoice(evento.data.object);
	const payloadOk =
		payload &&
		payload.tomador_doc === '11222333000181' &&
		payload.tomador_razao === 'Acme Digital LTDA' &&
		payload.valor === '199.00' &&
		/^\d{4}-\d{2}$/.test(payload.competencia);

	if (!sigOk || !payloadOk) {
		console.error('Self-test Stripe->NFS-e falhou:', { sigOk, payload });
		process.exit(1);
	}
	console.log('Self-test Stripe -> notas.dev OK:', payload);
}

function subirServidor() {
	const STRIPE_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
	const NOTAS_API_KEY = process.env.NOTAS_API_KEY || '';
	const NOTAS_BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
	const NOTAS_EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';
	const PORTA = Number(process.env.PORT || 3001);

	if (!STRIPE_SECRET || !NOTAS_API_KEY) {
		console.error('Defina STRIPE_WEBHOOK_SECRET e NOTAS_API_KEY (ou rode com --self-test).');
		process.exit(1);
	}

	const LIMITE_CORPO_BYTES = 1024 * 1024; // 1 MiB

	const server = createServer((req, res) => {
		if (req.method !== 'POST' || req.url !== '/webhooks/stripe') {
			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'not_found' }));
			return;
		}

		const contentLength = req.headers['content-length'];
		if (contentLength !== undefined && Number(contentLength) > LIMITE_CORPO_BYTES) {
			res.writeHead(413, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ error: 'payload_too_large' }));
			req.destroy();
			return;
		}

		const chunks = [];
		let totalBytes = 0;
		let excedeu = false;
		req.on('data', (c) => {
			if (excedeu) return;
			totalBytes += c.length;
			if (totalBytes > LIMITE_CORPO_BYTES) {
				excedeu = true;
				chunks.length = 0;
				res.writeHead(413, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ error: 'payload_too_large' }));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on('end', async () => {
			if (excedeu || res.writableEnded) return;
			try {
				const corpoCru = Buffer.concat(chunks, totalBytes).toString('utf8');
				if (!verificarAssinaturaStripe(STRIPE_SECRET, req.headers['stripe-signature'], corpoCru)) {
					res.writeHead(401, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ error: 'assinatura_stripe_invalida' }));
					return;
				}

				let evento;
				try {
					evento = JSON.parse(corpoCru);
				} catch {
					res.writeHead(400, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ error: 'json_invalido' }));
					return;
				}
				if (evento.type !== 'invoice.paid') {
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ ok: true, ignorado: evento.type }));
					return;
				}

				const invoice = evento.data.object;
				const payload = montarPayloadNfseDeStripeInvoice(invoice);
				if (!payload) {
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ ok: true, ignorado: 'valor_zero' }));
					return;
				}

				// Idempotency-Key derivada do ID da fatura do Stripe: garante no máximo 1 NFS-e por fatura.
				const idempotencyKey = `stripe-inv-${invoice.id}`;
				const resultado = await emitirNoNotasDev({
					baseUrl: NOTAS_BASE_URL,
					apiKey: NOTAS_API_KEY,
					empresaId: NOTAS_EMPRESA_ID,
					idempotencyKey,
					payload,
				});

				console.log('[stripe->notas.dev]', {
					invoice: invoice.id,
					nota_id: resultado.nota.nota_id,
					status: resultado.nota.status,
					replayed: resultado.replayed,
				});
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ ok: true, nota_id: resultado.nota.nota_id, status: resultado.nota.status }));
			} catch (err) {
				console.error('[stripe->notas.dev] erro:', err.message);
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ error: 'falha_emissao', detail: err.message }));
			}
		});
	});

	server.listen(PORTA, '127.0.0.1', () => {
		console.log(`Ponte Stripe -> notas.dev ouvindo em http://127.0.0.1:${PORTA}/webhooks/stripe`);
	});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (process.argv.includes('--self-test')) {
		rodarSelfTest();
	} else {
		subirServidor();
	}
}
