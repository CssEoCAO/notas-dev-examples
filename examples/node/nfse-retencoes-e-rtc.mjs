/**
 * Emissão de NFS-e com overrides fiscais por nota:
 *  - Código de serviço LC 116 + NBS + classificação IBS/CBS (Reforma Tributária / RTC)
 *  - ISS retido pelo tomador (`iss_retido: true` + `aliquota_iss`)
 *  - Retenções federais (`irrf`, `pis`, `cofins`, `csll`, `inss`, `cst_pis_cofins`, `tipo_retencao_pis_cofins`)
 *  - Endereço completo do tomador
 *  - Flags opcionais:
 *      --sem-tomador  -> emite com `tomador_tipo: "nao_identificado"` (omite `<toma>` na DPS)
 *      --homologacao  -> emite em homologação real gratuita (`ambiente: "homologacao"`, exige chave de produção + A1)
 *
 * Atenção fiscal:
 *  - Os valores em `retencoes` são em R$ já calculados pelo seu ERP/contador (a API não calcula alíquotas).
 *  - `reg_esp_trib: "6"` (Sociedade de Profissionais / ISS fixo) vale apenas para `op_simp_nac: "1"`.
 *  - Consulte a correlação oficial LC 116 -> NBS -> IBS/CBS via MCP (`buscar_servicos`) ou com seu contador.
 *
 * Uso (teste simulado sem A1):
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node examples/node/nfse-retencoes-e-rtc.mjs
 *
 * Uso (homologação real gratuita na SEFIN / SP capital com chave de produção):
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/node/nfse-retencoes-e-rtc.mjs --homologacao
 */

import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';
const SEM_TOMADOR = process.argv.includes('--sem-tomador');
const HOMOLOGACAO = process.argv.includes('--homologacao');

export function montarPayloadNfseCompleta({ semTomador = false, homologacao = false } = {}) {
	const base = {
		valor: '1000.00',
		competencia: '2026-12',
		discriminacao: 'Servicos medicos especializados — Consulta e procedimento clinico (Pedido #2084)',
		// Override fiscal por nota (sem alterar o padrão salvo na empresa):
		configuracao: {
			codigo_servico: '04.01.01', // Medicina e biomedicina (LC 116)
			codigo_nbs: '123012200', // Serviços médicos especializados (Anexo VIII)
			// Reforma Tributária (IBS/CBS — redução 60% saúde humana, Anexo III):
			rtc_cst: '200',
			rtc_cclass_trib: '200029',
			rtc_indop: '030101',
			// ISS retido exige informar a alíquota aplicável:
			calcular_iss: true,
			iss_retido: true,
			aliquota_iss: '5.00',
			// Retenções federais calculadas pelo ERP (valores em R$):
			retencoes: {
				irrf: '15.00',
				pis: '6.50',
				cofins: '30.00',
				csll: '10.00',
				cst_pis_cofins: '01',
				tipo_retencao_pis_cofins: '0',
			},
		},
		...(homologacao ? { ambiente: 'homologacao' } : {}),
	};

	if (semTomador) {
		// Para NFS-e sem tomador identificado, informe `tomador_tipo: "nao_identificado"`
		// e NÃO envie `tomador_doc`, `tomador_razao`, `tomador_pais` ou `endereco`.
		return { ...base, tomador_tipo: 'nao_identificado' };
	}

	return {
		...base,
		tomador_doc: '11222333000181',
		tomador_razao: 'Hospital Modelo LTDA',
		endereco: {
			logradouro: 'Avenida Paulista',
			numero: '1000',
			complemento: 'Conjunto 802',
			bairro: 'Bela Vista',
			cep: '01310100',
			uf: 'SP',
			codigo_municipio: 3550308,
		},
	};
}

async function main() {
	if (!API_KEY) {
		console.error('Defina NOTAS_API_KEY (ex.: nmcp_test_... ou chave de produção com --homologacao).');
		process.exit(1);
	}
	if (HOMOLOGACAO && API_KEY.startsWith('nmcp_test_')) {
		console.error(
			'Homologação real (ambiente: "homologacao") usa o A1 real da empresa e exige chave de produção (nmcp_...).',
		);
		process.exit(1);
	}

	const idempotencyKey = process.env.IDEMPOTENCY_KEY || `nfse-rtc-2084-${Date.now().toString(36)}`;
	const payload = montarPayloadNfseCompleta({ semTomador: SEM_TOMADOR, homologacao: HOMOLOGACAO });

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

	console.log('NFS-e processada:', {
		nota_id: dados.nota.nota_id,
		status: dados.nota.status,
		ambiente: dados.nota.ambiente ?? (dados.teste ? 'teste' : 'producao'),
		sem_valor_fiscal: Boolean(dados.nota.sem_valor_fiscal || dados.teste),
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
