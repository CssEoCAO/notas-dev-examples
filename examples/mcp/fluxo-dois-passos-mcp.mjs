/**
 * Demonstra o fluxo obrigatório de 2 passos (prévia + confirmação humana) do servidor MCP
 * do notas.dev (`https://notas.dev/mcp`) com Node.js 20+ (zero dependências).
 *
 * Regra de segurança do MCP do notas.dev:
 *  - `emitir_nota` NUNCA transmite nem cobra: devolve uma prévia completa e um `confirmacao_token`.
 *  - `confirmar_emissao` só deve ser chamada após OK explícito de um humano conferindo CNPJ,
 *    tomador, valor e discriminação.
 *  - Para testar sem efeito fiscal e sem débito pelo MCP, envie `"ambiente": "homologacao"`
 *    (com chave de produção `nmcp_...` + A1 real). Chaves `nmcp_test_` retornam 403 no `/mcp`.
 *
 * Uso (em homologação gratuita — nunca emite nota fiscal de produção sem sua escolha):
 *   NOTAS_API_KEY="nmcp_sua_chave_producao" node examples/mcp/fluxo-dois-passos-mcp.mjs
 */

import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const MCP_URL = process.env.NOTAS_MCP_URL || 'https://notas.dev/mcp';
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';

let proximoId = 1;

async function chamarTool(name, args) {
	const res = await fetch(MCP_URL, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			'X-API-Key': API_KEY,
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: proximoId++,
			method: 'tools/call',
			params: { name, arguments: args },
		}),
	});
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} no MCP: ${await res.text()}`);
	}
	const envelope = await res.json();
	if (envelope.error) {
		throw new Error(`JSON-RPC ${envelope.error.code}: ${envelope.error.message}`);
	}
	const texto = envelope.result?.content?.[0]?.text || '{}';
	return JSON.parse(texto);
}

async function main() {
	if (!API_KEY || API_KEY.startsWith('nmcp_test_')) {
		console.error(
			'Defina NOTAS_API_KEY com sua chave de produção (nmcp_...). O /mcp não aceita chave nmcp_test_; este script usa ambiente="homologacao" (grátis, sem valor fiscal).',
		);
		process.exit(1);
	}

	console.log('1) Verificando prontidão da empresa via MCP (verificar_prontidao)...');
	const prontidao = await chamarTool('verificar_prontidao', EMPRESA_ID ? { empresa_id: EMPRESA_ID } : {});
	console.log('   Pronto para emitir:', prontidao.prontidao?.pronto);

	console.log('\n2) Passo 1 — Gerando PRÉVIA via MCP (emitir_nota em homologacao)...');
	const previa = await chamarTool('emitir_nota', {
		...(EMPRESA_ID ? { empresa_id: EMPRESA_ID } : {}),
		tomador_doc: '11222333000181',
		tomador_razao: 'Acme Digital LTDA',
		valor: '150.00',
		competencia: '2026-12',
		discriminacao: 'Teste de emissao em dois passos via MCP (homologacao)',
		ambiente: 'homologacao',
	});

	console.log('\nPrévia devolvida pelo notas.dev:');
	console.log(JSON.stringify(previa, null, 2));

	const token = previa.confirmacao_token;
	if (!token) {
		console.error('\nA prévia não retornou confirmacao_token (confira o erro ou a prontidão acima).');
		process.exit(1);
	}

	const rl = createInterface({ input, output });
	try {
		const resposta = (await rl.question('\nConfirma transmitir esta prévia em homologação? (digite SIM): ')).trim();
		if (resposta !== 'SIM') {
			console.log('Emissão cancelada pelo usuário. Nada foi transmitido.');
			return;
		}
	} finally {
		rl.close();
	}

	console.log('\n3) Passo 2 — Transmitindo após OK humano explícito (confirmar_emissao)...');
	const resultado = await chamarTool('confirmar_emissao', { confirmacao_token: token });
	console.log(JSON.stringify(resultado, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
