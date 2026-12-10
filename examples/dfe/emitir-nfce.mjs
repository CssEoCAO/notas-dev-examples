/**
 * Emissão de NFC-e (modelo 65, venda no balcão/PDV, beta) na API REST do notas.dev (/v1/nfce).
 *
 * Pré-requisitos para NFC-e em homologação:
 *  - Chave de API de produção (`nmcp_...`, pois `nmcp_test_` simula apenas NFS-e)
 *  - Certificado A1 + IE/CRT + CSC de homologação cadastrados em `PUT /v1/emitente`
 *    (`csc_homologacao_id` + `csc_homologacao` — o token secreto nunca retorna no `GET`)
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/dfe/emitir-nfce.mjs
 *   # Apenas validar no XSD sem transmitir:
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/dfe/emitir-nfce.mjs --so-validar
 */

import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';
const SO_VALIDAR = process.argv.includes('--so-validar');

function headersComuns(extras = {}) {
	return {
		Authorization: `Bearer ${API_KEY}`,
		...(EMPRESA_ID ? { 'X-Empresa-Id': EMPRESA_ID } : {}),
		...extras,
	};
}

async function apiJson(metodo, caminho, { body, headers } = {}) {
	const res = await fetch(`${BASE_URL}${caminho}`, {
		method: metodo,
		headers: headersComuns({
			...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
			...headers,
		}),
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}
	return dados;
}

/**
 * Exemplo de configuração do CSC de homologação via API (`PUT /v1/emitente`).
 * Descomente e chame uma vez quando precisar gravar ou rotacionar o CSC da SEFAZ.
 */
export async function configurarCscHomologacao({ cscId, cscToken }) {
	return apiJson('PUT', '/emitente', {
		body: {
			csc_homologacao_id: cscId,
			csc_homologacao: cscToken,
		},
	});
}

export function montarPedidoNfceHomologacao() {
	return {
		ambiente: 'homologacao',
		natureza_operacao: 'VENDA AO CONSUMIDOR',
		tipo: 'saida',
		finalidade: 'normal',
		consumidor_final: true,
		presenca: 1, // 1 = Operação presencial (balcão / PDV)
		// Em NFC-e o destinatário é opcional; se quiser identificar, informe apenas `cpf` ou `cnpj`.
		itens: [
			{
				codigo: 'CAFE-001',
				descricao: 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
				ncm: '09012100', // Café torrado — substitua pelo NCM real
				cfop: '5102',
				unidade: 'UN',
				quantidade: 2,
				valor_unitario: '14.50',
			},
		],
		pagamentos: [
			{
				forma: 'pix',
				valor: '29.00',
			},
		],
	};
}

async function main() {
	if (!API_KEY || API_KEY.startsWith('nmcp_test_')) {
		console.error(
			'Defina NOTAS_API_KEY com sua chave de produção (nmcp_...). Para testar NFC-e grátis, use "ambiente": "homologacao".',
		);
		process.exit(1);
	}

	const { emitente } = await apiJson('GET', '/emitente');
	console.log('Emitente NFC-e:', {
		uf: emitente.uf,
		csc_homologacao_definido: emitente.csc_homologacao_definido,
		csc_definido: emitente.csc_definido,
	});

	if (!emitente.csc_homologacao_definido) {
		console.error(
			'CSC de homologação ainda não cadastrado. Cadastre no painel ou via PUT /v1/emitente (csc_homologacao_id + csc_homologacao).',
		);
		process.exit(1);
	}

	const pedido = montarPedidoNfceHomologacao();

	console.log('Validando NFC-e no XSD (POST /v1/nfce/validar)...');
	const validacao = await apiJson('POST', '/nfce/validar', { body: pedido });
	console.log('Validação OK:', validacao);

	if (SO_VALIDAR) return;

	const idempotencyKey = process.env.IDEMPOTENCY_KEY || `nfce-pdv-${Date.now().toString(36)}`;
	const { documento: doc } = await apiJson('POST', '/nfce', {
		headers: { 'Idempotency-Key': idempotencyKey },
		body: pedido,
	});
	console.log('NFC-e emitida:', {
		id: doc.id,
		status: doc.status,
		numero: doc.numero,
		chave: doc.chave,
		protocolo: doc.protocolo,
	});

	if (doc.status === 'autorizada') {
		for (const [tipo, ext] of [
			['pdf', 'pdf'],
			['xml', 'xml'],
		]) {
			const res = await fetch(`${BASE_URL}/nfce/${doc.id}/${tipo}`, { headers: headersComuns() });
			if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar ${tipo}`);
			const bytes = Buffer.from(await res.arrayBuffer());
			const arq = `nfce-${doc.id}.${ext}`;
			await writeFile(arq, bytes);
			console.log(`Salvo: ${arq} (${bytes.length} bytes)`);
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
