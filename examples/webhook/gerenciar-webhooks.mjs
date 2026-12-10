/**
 * Ciclo completo de gerenciamento de webhooks pela API `/v1/webhooks` do notas.dev (Node.js 20+).
 *
 * Funciona tanto com chave de produção (`nmcp_...`) quanto com chave de teste (`nmcp_test_...`):
 * webhooks de produção e de teste ficam completamente isolados por empresa (até 5 por empresa).
 *
 * Comandos:
 *   listar                                 Lista webhooks cadastrados na empresa
 *   criar <https://url> [ev1,ev2...]       Cadastra webhook e imprime o segredo `whsec_...` (só aparece aqui!)
 *   testar <wh_...>                        Dispara evento `webhook.teste` assinado e mostra o status HTTP
 *   entregas <wh_...>                      Lista as últimas entregas para depuração
 *   reenviar <wh_...> <ent_...>            Reenvia uma entrega falhada com o mesmo `X-Notas-Entrega`
 *   rotacionar <wh_...>                    Troca o segredo `whsec_...` (o anterior para de assinar na hora)
 *   apagar <wh_...>                        Remove o webhook
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node examples/webhook/gerenciar-webhooks.mjs criar https://api.seuapp.com/webhooks/notas-dev nota.autorizada,nota.rejeitada
 */

import { pathToFileURL } from 'node:url';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';

async function apiJson(metodo, caminho, body) {
	const res = await fetch(`${BASE_URL}${caminho}`, {
		method: metodo,
		headers: {
			Authorization: `Bearer ${API_KEY}`,
			...(EMPRESA_ID ? { 'X-Empresa-Id': EMPRESA_ID } : {}),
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

export function montarPayloadCriarWebhook(url, eventosCsv) {
	const eventos = eventosCsv
		? eventosCsv
				.split(',')
				.map((e) => e.trim())
				.filter(Boolean)
		: undefined;
	return eventos?.length ? { url, eventos } : { url };
}

async function main() {
	if (!API_KEY) {
		console.error('Defina NOTAS_API_KEY (funciona com nmcp_test_ ou chave de produção).');
		process.exit(1);
	}

	const [cmd, arg1, arg2] = process.argv.slice(2);

	switch (cmd) {
		case 'listar': {
			const res = await apiJson('GET', '/webhooks');
			console.log(JSON.stringify(res.webhooks, null, 2));
			return;
		}
		case 'criar': {
			if (!arg1) throw new Error('Informe a URL HTTPS pública (ex.: https://api.seuapp.com/webhooks/notas-dev).');
			const res = await apiJson('POST', '/webhooks', montarPayloadCriarWebhook(arg1, arg2));
			console.log('Webhook criado! Guarde o campo `segredo` no seu cofre (ele só aparece nesta resposta):');
			console.log(JSON.stringify(res.webhook, null, 2));
			return;
		}
		case 'testar': {
			if (!arg1) throw new Error('Informe o id do webhook (wh_...).');
			const res = await apiJson('POST', `/webhooks/${arg1}/testar`);
			console.log('Resultado do webhook.teste:', res);
			return;
		}
		case 'entregas': {
			if (!arg1) throw new Error('Informe o id do webhook (wh_...).');
			const res = await apiJson('GET', `/webhooks/${arg1}/entregas?limite=20`);
			console.log(JSON.stringify(res.entregas, null, 2));
			return;
		}
		case 'reenviar': {
			if (!arg1 || !arg2) throw new Error('Uso: reenviar <wh_...> <ent_...>');
			const res = await apiJson('POST', `/webhooks/${arg1}/entregas/${arg2}/reenviar`);
			console.log('Reenvio executado:', res);
			return;
		}
		case 'rotacionar': {
			if (!arg1) throw new Error('Informe o id do webhook (wh_...).');
			const res = await apiJson('POST', `/webhooks/${arg1}/segredo`);
			console.log('Novo segredo ativo imediatamente (atualize WEBHOOK_SECRET no receptor):');
			console.log(JSON.stringify(res.webhook, null, 2));
			return;
		}
		case 'apagar': {
			if (!arg1) throw new Error('Informe o id do webhook (wh_...).');
			const res = await apiJson('DELETE', `/webhooks/${arg1}`);
			console.log('Webhook apagado:', res);
			return;
		}
		default:
			console.log('Uso: node examples/webhook/gerenciar-webhooks.mjs <listar|criar|testar|entregas|reenviar|rotacionar|apagar>');
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
