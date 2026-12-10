/**
 * Onboarding programático multi-CNPJ para SaaS, ERPs e contabilidades na API `/v1` do notas.dev.
 *
 * Sem mensalidade e sem taxa por CNPJ (R$ 0,00 por empresa cadastrada; R$ 0,10 só por nota autorizada).
 * Exige chave multi-empresa de produção com escopo `onboarding` (https://notas.dev/app/chaves).
 *
 * Fluxo completo demonstrado:
 *  1. `POST /v1/empresas`              -> cria um novo tenant (empresa) na sua conta
 *  2. `POST /v1/certificado/convites`  -> gera link efêmero Dropzone A1 de uso único (seu backend
 *                                         nunca toca na senha do `.pfx`; também inclui helper opcional
 *                                         para upload direto `POST /v1/certificado` multipart/form-data)
 *  3. `PATCH /v1/empresa/configuracao` -> configura regime, LC 116, NBS e série (após o A1 chegar)
 *  4. `GET /v1/prontidao`              -> checa checklist fiscal completo antes da 1ª nota
 *  5. `POST /v1/notas`                 -> emite no CNPJ do tenant via header `X-Empresa-Id`
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_chave_multi_empresa_onboarding" \
 *   TENANT_APELIDO="Clinica Exemplo LTDA" \
 *   TENANT_CNPJ="11222333000181" \
 *   node examples/multi-cnpj/onboarding-saas.mjs
 */

import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';

function headersDaEmpresa(empresaId, extras = {}) {
	return {
		Authorization: `Bearer ${API_KEY}`,
		// Regra multi-CNPJ: na API REST, o seletor vai SEMPRE no header X-Empresa-Id (nunca no corpo JSON).
		...(empresaId ? { 'X-Empresa-Id': empresaId } : {}),
		...extras,
	};
}

async function apiJson(metodo, caminho, { empresaId, body, headers } = {}) {
	const res = await fetch(`${BASE_URL}${caminho}`, {
		method: metodo,
		headers: headersDaEmpresa(empresaId, {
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
 * Alternativa ao Dropzone A1: upload direto do `.pfx`/`.p12` pelo backend (`multipart/form-data`).
 * Valida senha, validade e isolamento do CNPJ (rejeita com 409 se divergir de `cnpjEsperado`).
 */
export async function enviarCertificadoDireto({ empresaId, caminhoPfx, senha, cnpjEsperado }) {
	const bytes = await readFile(caminhoPfx);
	const form = new FormData();
	form.append('certificado', new Blob([bytes], { type: 'application/x-pkcs12' }), basename(caminhoPfx));
	form.append('senha', senha);
	if (cnpjEsperado) form.append('cnpj_esperado', cnpjEsperado);

	const res = await fetch(`${BASE_URL}/certificado`, {
		method: 'POST',
		headers: headersDaEmpresa(empresaId),
		body: form,
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}
	return dados;
}

export function montarConfigFiscalPadrao() {
	return {
		op_simp_nac: '3', // 1 = Não optante, 2 = MEI, 3 = ME/EPP Simples Nacional
		codigo_servico: '01.05',
		codigo_nbs: '111032200',
		aliquota_simples: '6.00',
		calcular_iss: false,
		serie: '1',
		prox_numero_dps: 1,
	};
}

export function montarPayloadConviteDropzone(cnpjEsperado) {
	return {
		validade_horas: 72, // 1 a 168 horas
		...(cnpjEsperado ? { cnpj_esperado: cnpjEsperado } : {}),
		nota_contador: 'Envie o e-CNPJ A1 (.pfx) para liberar a emissão automática de NFS-e.',
	};
}

async function main() {
	if (!API_KEY || API_KEY.startsWith('nmcp_test_')) {
		console.error('Defina NOTAS_API_KEY com uma chave multi-empresa de produção (escopo onboarding).');
		process.exit(1);
	}

	const apelido = process.env.TENANT_APELIDO || 'Cliente SaaS Exemplo LTDA';
	const cnpjEsperado = process.env.TENANT_CNPJ || '';

	console.log(`1) Criando empresa "${apelido}" em POST /v1/empresas...`);
	const { empresa } = await apiJson('POST', '/empresas', {
		body: { apelido },
	});
	console.log('   Empresa criada:', { id: empresa.id, apelido: empresa.apelido });

	console.log('\n2) Gerando link efêmero Dropzone A1 (POST /v1/certificado/convites)...');
	const { convite, mensagem_whatsapp: mensagemWhatsapp } = await apiJson('POST', '/certificado/convites', {
		empresaId: empresa.id,
		body: montarPayloadConviteDropzone(cnpjEsperado),
	});
	console.log('   Convite criado (uso único):', {
		id: convite.id,
		url: convite.url,
		expira_em: convite.expira_em,
	});
	console.log('\n   Mensagem pronta para enviar ao cliente/contador:\n');
	console.log(mensagemWhatsapp);

	console.log('\n3) Próximos passos depois que o cliente enviar o A1 pelo link acima:');
	console.log(`   - PATCH /v1/empresa/configuracao com X-Empresa-Id: ${empresa.id}`);
	console.log('     Payload sugerido:', JSON.stringify(montarConfigFiscalPadrao()));
	console.log(`   - GET   /v1/prontidao            com X-Empresa-Id: ${empresa.id}`);
	console.log(`   - POST  /v1/notas                com X-Empresa-Id: ${empresa.id} + Idempotency-Key`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
