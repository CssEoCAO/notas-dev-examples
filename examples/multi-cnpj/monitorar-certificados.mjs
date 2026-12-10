/**
 * Monitor de validade de Certificados A1 para contas multi-CNPJ (SaaS, ERPs e contabilidades).
 *
 * O que este script faz:
 *  1. Percorre todas as empresas da conta com paginação (`GET /v1/empresas?limite=100&offset=...`)
 *  2. Consulta `GET /v1/certificado` de cada empresa via header `X-Empresa-Id`
 *  3. Agrupa empresas por status: `vencido`, `atencao` (<= 30 dias), `falta` e `ok`
 *  4. Com a flag `--gerar-convites`, cria automaticamente um link Dropzone A1 de renovação
 *     (`POST /v1/certificado/convites`) para cada empresa com certificado vencido ou em atenção
 *
 * Uso (somente leitura — ideal para rodar em cron diário):
 *   NOTAS_API_KEY="nmcp_sua_chave_multi_empresa" node examples/multi-cnpj/monitorar-certificados.mjs
 *
 * Uso (gerando links de renovação Dropzone A1 automaticamente):
 *   NOTAS_API_KEY="nmcp_sua_chave_multi_empresa" node examples/multi-cnpj/monitorar-certificados.mjs --gerar-convites
 */

import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const GERAR_CONVITES = process.argv.includes('--gerar-convites');

async function apiJson(metodo, caminho, { empresaId, body } = {}) {
	const res = await fetch(`${BASE_URL}${caminho}`, {
		method: metodo,
		headers: {
			Authorization: `Bearer ${API_KEY}`,
			...(empresaId ? { 'X-Empresa-Id': empresaId } : {}),
			...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}
	return dados;
}

async function listarTodasAsEmpresas() {
	const todas = [];
	let offset = 0;
	const limite = 100;

	while (true) {
		const pagina = await apiJson('GET', `/empresas?limite=${limite}&offset=${offset}`);
		todas.push(...pagina.empresas);
		if (!pagina.tem_mais || pagina.empresas.length === 0) break;
		offset += pagina.empresas.length;
	}
	return todas;
}

async function main() {
	if (!API_KEY || API_KEY.startsWith('nmcp_test_')) {
		console.error('Defina NOTAS_API_KEY com uma chave de produção (GET /v1/certificado lê o cadastro real).');
		process.exit(1);
	}

	const empresas = await listarTodasAsEmpresas();
	console.log(`Empresas encontradas na conta: ${empresas.length}\n`);

	const alertas = [];

	for (const emp of empresas) {
		const { certificado } = await apiJson('GET', '/certificado', { empresaId: emp.id });
		const linha = {
			empresa_id: emp.id,
			apelido: emp.apelido,
			cnpj: certificado.cnpj || emp.cnpj,
			status: certificado.status, // ok | atencao | vencido | falta
			validade: certificado.validade,
			dias_restantes: certificado.dias_restantes,
		};
		console.log(
			`[${linha.status.toUpperCase().padEnd(7)}] ${linha.apelido} (${linha.cnpj ?? 'sem CNPJ'}) — validade=${linha.validade ?? 'n/a'} dias=${linha.dias_restantes ?? 'n/a'}`,
		);

		if (certificado.status === 'vencido' || certificado.status === 'atencao' || certificado.status === 'falta') {
			alertas.push(linha);
		}
	}

	console.log(`\nResumo: ${alertas.length} empresa(s) precisam de atenção ou renovação de A1.`);

	if (GERAR_CONVITES && alertas.length > 0) {
		console.log('\nGerando links efêmeros Dropzone A1 de renovação...');
		for (const item of alertas) {
			const { convite } = await apiJson('POST', '/certificado/convites', {
				empresaId: item.empresa_id,
				body: {
					validade_horas: 120,
					...(item.cnpj ? { cnpj_esperado: item.cnpj } : {}),
					nota_contador: `Renovação preventiva do certificado A1 (${item.apelido}).`,
				},
			});
			console.log(` - ${item.apelido}: ${convite.url} (expira em ${convite.expira_em})`);
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
