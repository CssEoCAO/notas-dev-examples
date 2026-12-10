/**
 * Cliente MCP Streamable HTTP (JSON-RPC 2.0) em Node.js 20+ (zero dependências)
 * falando direto com `https://notas.dev/mcp` SEM LOGIN e SEM API KEY.
 *
 * O que este exemplo executa ao vivo gratuitamente:
 *  1. `initialize`       -> handshake MCP e leitura das capacidades do servidor
 *  2. `tools/list`       -> lista todas as ferramentas declaradas
 *  3. `resources/list`   -> lista os 3 MCP Resources públicos (`notas-dev://docs/*`)
 *  4. `tools/call`       -> chama `consultar_municipio` (Campinas/SP) e `buscar_servicos` (software)
 *  5. `resources/read`   -> lê o início do resource `notas-dev://docs/skill`
 *
 * Uso (funciona na hora, sem credenciais):
 *   node examples/mcp/cliente-mcp-publico.mjs
 *   node examples/mcp/cliente-mcp-publico.mjs "Belo Horizonte" MG "01.05"
 */

import { pathToFileURL } from 'node:url';

const MCP_URL = process.env.NOTAS_MCP_URL || 'https://notas.dev/mcp';
let proximoId = 1;

export async function rpcMcp(method, params = {}, headersExtras = {}) {
	const res = await fetch(MCP_URL, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			...headersExtras,
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: proximoId++,
			method,
			params,
		}),
	});

	if (!res.ok) {
		throw new Error(`HTTP ${res.status} em ${method}: ${await res.text()}`);
	}

	const envelope = await res.json();
	if (envelope.error) {
		throw new Error(`JSON-RPC ${envelope.error.code}: ${envelope.error.message}`);
	}
	return envelope.result;
}

async function main() {
	const cidade = process.argv[2] || 'Campinas';
	const uf = process.argv[3] || 'SP';
	const itemServico = process.argv[4] || '01.05';

	console.log(`==> Conectando ao servidor MCP remoto (${MCP_URL}) sem autenticação...\n`);

	const init = await rpcMcp('initialize', {
		protocolVersion: '2025-03-26',
		capabilities: {},
		clientInfo: { name: 'notas-dev-examples-node', version: '1.0.0' },
	});
	console.log('1) Handshake OK:', init.serverInfo, '| protocolo:', init.protocolVersion);

	const { tools } = await rpcMcp('tools/list');
	const { resources } = await rpcMcp('resources/list');
	console.log(`2) Catálogo: ${tools.length} ferramenta(s) e ${resources.length} resource(s):`);
	for (const r of resources) {
		console.log(`   - ${r.uri} (${r.mimeType})`);
	}

	console.log(`\n3) tools/call -> consultar_municipio(${cidade}/${uf}):`);
	const resMunicipio = await rpcMcp('tools/call', {
		name: 'consultar_municipio',
		arguments: { nome: cidade, uf },
	});
	const dadosMunicipio = JSON.parse(resMunicipio.content[0].text);
	console.log(JSON.stringify(dadosMunicipio.municipios?.[0] ?? dadosMunicipio, null, 2));

	console.log(`\n4) tools/call -> buscar_servicos(item="${itemServico}"):`);
	const resServico = await rpcMcp('tools/call', {
		name: 'buscar_servicos',
		arguments: { item: itemServico, limite: 3 },
	});
	const dadosServico = JSON.parse(resServico.content[0].text);
	console.log(
		JSON.stringify(
			{
				item: dadosServico.item,
				descricao: dadosServico.descricao,
				nbs: (dadosServico.nbs || []).slice(0, 3),
				ibs_cbs: (dadosServico.ibs_cbs || []).slice(0, 2),
			},
			null,
			2,
		),
	);

	console.log('\n5) resources/read -> notas-dev://docs/skill (primeiras 5 linhas):');
	const resSkill = await rpcMcp('resources/read', { uri: 'notas-dev://docs/skill' });
	const textoSkill = resSkill.contents?.[0]?.text || '';
	console.log(textoSkill.split('\n').slice(0, 5).join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
