/**
 * Emissão de NF-e (modelo 55, beta) na API REST do notas.dev (/v1/nfe) com Node.js 20+.
 *
 * Recursos demonstrados:
 *  1. Checar disponibilidade da SEFAZ (`GET /v1/sefaz/status?tipo=nfe&ambiente=homologacao`)
 *     e o cadastro do emitente (`GET /v1/emitente` — IE, CRT e validade do certificado A1)
 *  2. Validação prévia no XSD sem transmitir e sem gastar número (`POST /v1/nfe/validar`)
 *  3. Emissão em `ambiente: "homologacao"` (grátis — exige chave de produção `nmcp_...` + A1 real)
 *  4. Download direto do DANFE (`/v1/nfe/{id}/pdf`) e do XML protocolado (`/v1/nfe/{id}/xml`)
 *  5. Funções prontas para Carta de Correção (`POST /v1/nfe/{id}/carta-correcao` com Idempotency-Key),
 *     download do `procEventoNFe` (`/v1/nfe/{id}/eventos/{evento_id}/xml`) e cancelamento
 *
 * Atenção:
 *  - NF-e/NFC-e não usam chave `nmcp_test_`: use chave de produção com `"ambiente": "homologacao"`.
 *  - Para emitente do Simples Nacional (`crt: "1"`) ou MEI (`crt: "4"`), omitir `icms`, `pis` e `cofins`
 *    nos itens aplica automaticamente `CSOSN: "102"` e `PIS/COFINS CST: "49"` zerados.
 *  - Nunca invente NCM, CFOP ou CST: confira sempre com seu contador.
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/dfe/emitir-nfe.mjs
 *   # Apenas validar no XSD (dry-run, não transmite):
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/dfe/emitir-nfe.mjs --so-validar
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
	return { dados, headers: res.headers };
}

async function baixarArquivo(caminho, destino) {
	const res = await fetch(`${BASE_URL}${caminho}`, { headers: headersComuns() });
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} ao baixar ${caminho}: ${await res.text()}`);
	}
	const bytes = Buffer.from(await res.arrayBuffer());
	await writeFile(destino, bytes);
	return bytes.length;
}

/**
 * Monta um pedido de NF-e (modelo 55) em homologação compatível com `ESQUEMA_NFE`.
 * Em homologação, a SEFAZ exige o nome literal no destinatário abaixo.
 */
export function montarPedidoNfeHomologacao() {
	return {
		ambiente: 'homologacao',
		natureza_operacao: 'VENDA DE MERCADORIA',
		tipo: 'saida',
		finalidade: 'normal',
		consumidor_final: true,
		presenca: 2, // 2 = Operação não presencial (Internet)
		destinatario: {
			cnpj: '11222333000181',
			nome: 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
			ind_ie: 9, // 9 = Não Contribuinte
			email: 'fiscal@exemplo.com.br',
			endereco: {
				logradouro: 'Avenida Paulista',
				numero: '1000',
				bairro: 'Bela Vista',
				codigo_municipio: 3550308,
				municipio: 'Sao Paulo',
				uf: 'SP',
				cep: '01310100',
			},
		},
		itens: [
			{
				codigo: 'SKU-001',
				descricao: 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
				ncm: '84716052', // Teclado — substitua pelo NCM real do seu produto
				cfop: '5102', // Venda de mercadoria dentro do estado (use 6102 para interestadual)
				unidade: 'UN',
				quantidade: 1,
				valor_unitario: '129.90',
				// Simples Nacional / MEI (crt "1" ou "4"): omitir icms/pis/cofins aplica defaults seguros.
				// Em regime normal (crt "3"), informe explicitamente os grupos `icms`, `pis` e `cofins`.
			},
		],
		pagamentos: [
			{
				forma: 'pix', // Aceita apelidos (pix, cartao_credito, boleto...) ou tPag de 2 dígitos
				valor: '129.90',
			},
		],
		transporte: {
			modalidade_frete: 9, // 9 = Sem ocorrência de transporte
		},
		informacoes_complementares: 'Documento emitido em homologacao para teste de integracao via notas.dev.',
	};
}

/** Registra Carta de Correção (CC-e, evento 110110) e baixa o XML protocolado `procEventoNFe`. */
export async function enviarCartaCorrecao(documentoId, correcao) {
	// Envie sempre Idempotency-Key na CC-e para retries não incrementarem `sequencia` (nSeqEvento).
	const { dados } = await apiJson('POST', `/nfe/${documentoId}/carta-correcao`, {
		headers: { 'Idempotency-Key': `cce-${documentoId}-seq-1` },
		body: { correcao },
	});
	if (dados.evento_id) {
		await baixarArquivo(
			`/nfe/${documentoId}/eventos/${dados.evento_id}/xml`,
			`cce-${documentoId}-ev-${dados.evento_id}.xml`,
		);
	}
	return dados;
}

/** Cancela uma NF-e autorizada (justificativa obrigatória com 15 a 255 caracteres). */
export async function cancelarNfe(documentoId, justificativa) {
	const { dados } = await apiJson('POST', `/nfe/${documentoId}/cancelar`, {
		headers: { 'Idempotency-Key': `cancelar-nfe-${documentoId}` },
		body: { justificativa },
	});
	return dados.documento;
}

async function main() {
	if (!API_KEY || API_KEY.startsWith('nmcp_test_')) {
		console.error(
			'Defina NOTAS_API_KEY com sua chave de produção (nmcp_...). NF-e usa "ambiente": "homologacao" para testes gratuitos.',
		);
		process.exit(1);
	}

	console.log('1) Verificando emitente fiscal e status da SEFAZ...');
	const [{ dados: emitenteRes }, { dados: sefazRes }] = await Promise.all([
		apiJson('GET', '/emitente'),
		apiJson('GET', '/sefaz/status?tipo=nfe&ambiente=homologacao'),
	]);
	console.log('   Emitente pronto:', emitenteRes.emitente.pronto, '| UF:', emitenteRes.emitente.uf);
	console.log('   SEFAZ:', sefazRes);

	const pedido = montarPedidoNfeHomologacao();

	console.log('\n2) Validando NF-e no XSD sem transmitir (POST /v1/nfe/validar)...');
	const { dados: validacao } = await apiJson('POST', '/nfe/validar', { body: pedido });
	console.log('   XSD válido:', validacao);

	if (SO_VALIDAR) {
		console.log('Flag --so-validar ativa: encerrando sem transmitir à SEFAZ.');
		return;
	}

	const idempotencyKey = process.env.IDEMPOTENCY_KEY || `nfe-homolog-${Date.now().toString(36)}`;
	console.log(`\n3) Emitindo NF-e em homologação (Idempotency-Key: ${idempotencyKey})...`);
	const { dados: emissao, headers } = await apiJson('POST', '/nfe', {
		headers: { 'Idempotency-Key': idempotencyKey },
		body: pedido,
	});
	const doc = emissao.documento;
	console.log('   NF-e autorizada:', {
		id: doc.id,
		status: doc.status,
		numero: doc.numero,
		serie: doc.serie,
		chave: doc.chave,
		protocolo: doc.protocolo,
		replayed: headers.get('idempotency-replayed') === 'true',
	});

	if (doc.status === 'autorizada') {
		const pdfPath = `danfe-${doc.id}.pdf`;
		const xmlPath = `nfe-${doc.id}.xml`;
		const [pdfBytes, xmlBytes] = await Promise.all([
			baixarArquivo(`/nfe/${doc.id}/pdf`, pdfPath),
			baixarArquivo(`/nfe/${doc.id}/xml`, xmlPath),
		]);
		console.log(`   Arquivos salvos: ${pdfPath} (${pdfBytes} bytes) e ${xmlPath} (${xmlBytes} bytes)`);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
