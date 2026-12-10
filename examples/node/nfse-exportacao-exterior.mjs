/**
 * Emissão de NFS-e de exportação de serviços para tomador no exterior (`notas.dev` /v1/notas).
 *
 * Recursos demonstrados:
 *  - `tomador_tipo: "exterior"`, `tomador_pais` (ISO2), `tomador_nif` (opcional, até 40 chars)
 *  - `endereco_exterior` (preenche `<end>/<endExt>` na DPS nacional e em provedores municipais)
 *  - Bloco `exportacao` (`tribISSQN=3` + `cPaisResult` + `comExt` no Padrão Nacional):
 *      - `moeda`: código BACEN de 3 dígitos (`220` USD, `978` EUR, `790` BRL)
 *      - `valor_moeda`: valor na moeda estrangeira (`valor` raiz continua em BRL — R$)
 *      - `modo_prestacao`: `2` = transfronteiriço (ex.: software/consultoria remota)
 *      - `vinculo_prestacao`: `0` = sem vínculo entre prestador e tomador
 *
 * Uso (modo de teste sem certificado A1):
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node examples/node/nfse-exportacao-exterior.mjs
 *
 * Uso (homologação real com chave de produção + A1):
 *   NOTAS_API_KEY="nmcp_sua_chave" AMBIENTE="homologacao" node examples/node/nfse-exportacao-exterior.mjs
 */

import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';
const AMBIENTE = process.env.AMBIENTE || '';

export function montarPayloadExportacao({ ambiente = '' } = {}) {
	return {
		tomador_tipo: 'exterior',
		tomador_razao: 'Acme Cloud Inc.',
		tomador_pais: 'US',
		tomador_nif: '94-1234567',
		endereco_exterior: {
			pais: 'US',
			codigo_postal: '94107',
			cidade: 'San Francisco',
			estado_provincia_regiao: 'California',
			logradouro: '548 Market Street',
			numero: '100',
			bairro: 'Financial District',
		},
		exportacao: {
			pais_resultado: 'US',
			modo_prestacao: '2', // 2 = Transfronteiriço
			vinculo_prestacao: '0', // 0 = Sem vínculo
			moeda: '220', // 220 = Dólar dos EUA (tabela BACEN)
			valor_moeda: '1000.00',
			mecanismo_prestador: '01', // 01 = Nenhum mecanismo de apoio/fomento
			mecanismo_tomador: '01',
			movimentacao_temporaria_bens: '1', // 1 = Não se aplica
			compartilhar_mdic: false,
		},
		// `valor` na raiz é sempre em reais (R$) conforme a taxa de câmbio contábil da fatura:
		valor: '5800.00',
		competencia: '2026-12',
		discriminacao:
			'Software engineering and cloud architecture services exported to USA — Invoice #INV-2026-12 (USD 1,000.00)',
		configuracao: {
			codigo_servico: '01.05',
			codigo_nbs: '111032200',
		},
		...(ambiente ? { ambiente } : {}),
	};
}

async function main() {
	if (!API_KEY) {
		console.error('Defina NOTAS_API_KEY (ex.: nmcp_test_... em https://notas.dev/app/chaves).');
		process.exit(1);
	}

	const idempotencyKey = process.env.IDEMPOTENCY_KEY || `export-inv-2026-12-${Date.now().toString(36)}`;
	const payload = montarPayloadExportacao({ ambiente: AMBIENTE });

	const res = await fetch(`${BASE_URL}/notas`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${API_KEY}`,
			'Content-Type': 'application/json',
			'Idempotency-Key': idempotencyKey,
			...(EMPRESA_ID ? { 'X-Empresa-Id': EMPRESA_ID } : {}),
		},
		body: JSON.stringify(payload),
	});

	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}

	console.log('NFS-e de exportação processada:', {
		nota_id: dados.nota.nota_id,
		status: dados.nota.status,
		nfse_numero: dados.nota.nfse_numero,
		chave_acesso: dados.nota.chave_acesso,
		erro: dados.nota.erro,
	});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
