/**
 * Emissão de NFS-e na API REST do notas.dev (/v1/notas) com Node.js 20+ (zero dependências).
 *
 * Recursos demonstrados:
 *  - Autenticação via Authorization: Bearer (funciona com nmcp_test_ sem certificado A1)
 *  - Idempotency-Key obrigatória (8–128 chars) + detecção de replay (idempotency-replayed)
 *  - Header opcional X-Empresa-Id para contas multi-CNPJ (nunca no corpo JSON)
 *  - Polling automático quando a nota volta com status "pendente" (ex.: valor terminando em ,03)
 *  - Download direto de DANFSe (PDF) e XML via /v1/notas/{id}/danfse e /xml (HTTP 200 sem redirect)
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_test_..." node examples/node/emitir-nfse.mjs
 */

import { writeFile } from 'node:fs/promises';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY;
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID; // Opcional (emp_... ou CNPJ 14 dígitos)

if (!API_KEY) {
	console.error('Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).');
	process.exit(1);
}

function headersComuns(extras = {}) {
	return {
		Authorization: `Bearer ${API_KEY}`,
		...(EMPRESA_ID ? { 'X-Empresa-Id': EMPRESA_ID } : {}),
		...extras,
	};
}

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function emitirNfse({ idempotencyKey, payload }) {
	const res = await fetch(`${BASE_URL}/notas`, {
		method: 'POST',
		headers: headersComuns({
			'Content-Type': 'application/json',
			'Idempotency-Key': idempotencyKey,
		}),
		body: JSON.stringify(payload),
	});

	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}

	const replayed = res.headers.get('idempotency-replayed') === 'true';
	return { nota: dados.nota, replayed };
}

async function consultarNota(notaId) {
	const res = await fetch(`${BASE_URL}/notas/${notaId}`, {
		headers: headersComuns(),
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} ao consultar nota ${notaId}: ${dados.detail ?? dados.error}`);
	}
	return dados.nota;
}

async function aguardarDesfecho(notaInicial, { tentativasMax = 15, intervaloMs = 5000 } = {}) {
	let nota = notaInicial;
	for (let i = 1; i <= tentativasMax && nota.status === 'pendente'; i++) {
		console.log(`[polling ${i}/${tentativasMax}] Nota ${nota.nota_id} ainda pendente...`);
		await dormir(intervaloMs);
		nota = await consultarNota(nota.nota_id);
	}
	return nota;
}

async function baixarDocumento(notaId, tipo, caminhoDestino) {
	const res = await fetch(`${BASE_URL}/notas/${notaId}/${tipo}`, {
		headers: headersComuns(),
	});
	if (!res.ok) {
		const corpo = await res.text();
		throw new Error(`HTTP ${res.status} ao baixar ${tipo}: ${corpo}`);
	}
	const bytes = Buffer.from(await res.arrayBuffer());
	await writeFile(caminhoDestino, bytes);
	return bytes.length;
}

async function main() {
	// Derive sempre a Idempotency-Key de um identificador estável da venda/pedido (8–128 chars).
	const idempotencyKey = process.env.IDEMPOTENCY_KEY || 'pedido-node-1042-2026-12';

	const payload = {
		tomador_doc: '11222333000181',
		tomador_razao: 'Acme Digital LTDA',
		valor: '150.00', // Use "150.03" com nmcp_test_ para testar o polling de nota pendente
		competencia: '2026-12',
		discriminacao: 'Desenvolvimento e manutencao de software - Pedido #1042',
		// Opcional: emitir em homologação gratuita (SEFIN Produção Restrita / SP capital) com chave de produção:
		// ambiente: 'homologacao',
	};

	const { nota: respostaInicial, replayed } = await emitirNfse({ idempotencyKey, payload });
	console.log('Emissão recebida:', {
		nota_id: respostaInicial.nota_id,
		status: respostaInicial.status,
		replayed,
	});

	const nota = await aguardarDesfecho(respostaInicial);
	console.log('Desfecho final:', {
		nota_id: nota.nota_id,
		status: nota.status,
		nfse_numero: nota.nfse_numero,
		chave_acesso: nota.chave_acesso,
		erro: nota.erro,
	});

	if (nota.status === 'emitida') {
		const pdfPath = `nfse-${nota.nota_id}.pdf`;
		const xmlPath = `nfse-${nota.nota_id}.xml`;
		const [pdfBytes, xmlBytes] = await Promise.all([
			baixarDocumento(nota.nota_id, 'danfse', pdfPath),
			baixarDocumento(nota.nota_id, 'xml', xmlPath),
		]);
		console.log(`Documentos salvos: ${pdfPath} (${pdfBytes} bytes) e ${xmlPath} (${xmlBytes} bytes)`);
	} else if (nota.status === 'rejeitada') {
		console.error(`Nota rejeitada (sem cobrança): ${nota.erro}`);
		process.exitCode = 1;
	}
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
