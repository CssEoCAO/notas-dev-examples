/**
 * Validação automatizada local de todos os exemplos do repositório (zero dependências).
 *
 * O que confere:
 *  - Sintaxe de todos os `.mjs` (`node --check`) e `.ts` (`stripTypeScriptTypes` + `node --input-type=module --check`)
 *  - Sintaxe de todos os `.py` (`python3 -B` via `ast.parse`, sem sujar `__pycache__`)
 *  - Sintaxe de todos os `.sh` (`bash -n`)
 *  - Sintaxe de `.php` (`php -l`) e `.rb` (`ruby -c`) quando instalados no ambiente
 *  - Integridade JSON de todos os `.json` (incluindo nós/conexões dos workflows n8n)
 *  - Self-tests offline de verificação HMAC (Node, Python, Next.js Web Crypto, Cloudflare Worker, Stripe -> NFS-e, PHP e Go)
 *  - Com `--live-mcp`, executa também os clientes MCP públicos (somente leitura, sem login)
 *    contra `https://notas.dev/mcp`
 *
 * Uso:
 *   node scripts/verificar-exemplos.mjs
 *   node scripts/verificar-exemplos.mjs --live-mcp
 */

import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES_DIR = join(RAIZ, 'examples');
const LIVE_MCP = process.argv.includes('--live-mcp');

function listarArquivos(dir) {
	const saida = [];
	for (const entrada of readdirSync(dir)) {
		if (entrada === '__pycache__' || entrada.startsWith('.')) continue;
		const completo = join(dir, entrada);
		const st = statSync(completo);
		if (st.isDirectory()) {
			saida.push(...listarArquivos(completo));
		} else {
			saida.push(completo);
		}
	}
	return saida.sort();
}

function rodar(cmd, args, descricao, opcoes = {}) {
	try {
		execFileSync(cmd, args, { cwd: RAIZ, stdio: 'pipe', encoding: 'utf8', ...opcoes });
		console.log(`  [OK] ${descricao}`);
	} catch (err) {
		console.error(`  [FALHOU] ${descricao}`);
		if (err.stdout) console.error(err.stdout.trim());
		if (err.stderr) console.error(err.stderr.trim());
		process.exitCode = 1;
	}
}

function comandoExiste(cmd) {
	try {
		execFileSync('which', [cmd], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

async function testarCloudflareWorker() {
	try {
		const mod = await import(pathToFileURL(join(RAIZ, 'examples/webhook/cloudflare-worker.ts')).href);
		const worker = mod.default;
		const segredo = 'whsec_worker_teste_local';
		const agora = Math.floor(Date.now() / 1000);
		const corpo = JSON.stringify({
			id: 'ent_cf000000000000000000000000000000',
			evento: 'webhook.teste',
			criado_em: new Date(agora * 1000).toISOString(),
		});
		const v1 = createHmac('sha256', segredo).update(`${agora}.${corpo}`).digest('hex');
		const kv = new Map();
		const env = {
			NOTAS_WEBHOOK_SECRET: segredo,
			ENTREGAS_KV: {
				async get(k) {
					return kv.get(k) ?? null;
				},
				async put(k, v) {
					kv.set(k, v);
				},
			},
		};
		const tarefas = [];
		const ctx = { waitUntil: (p) => tarefas.push(p) };

		const criarReqValida = () =>
			new Request('https://worker.exemplo/webhooks/notas-dev', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-notas-assinatura': `t=${agora},v1=${v1}`,
					'x-notas-evento': 'webhook.teste',
					'x-notas-entrega': 'ent_cf000000000000000000000000000000',
				},
				body: corpo,
			});

		const res1 = await worker.fetch(criarReqValida(), env, ctx);
		const resDup = await worker.fetch(criarReqValida(), env, ctx);
		const bodyDup = await resDup.json();

		const reqInvalida = new Request('https://worker.exemplo/webhooks/notas-dev', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-notas-assinatura': `t=${agora},v1=${'0'.repeat(64)}`,
			},
			body: corpo,
		});
		const res401 = await worker.fetch(reqInvalida, env, ctx);
		await Promise.all(tarefas);

		if (res1.status !== 200 || resDup.status !== 200 || bodyDup.duplicada !== true || res401.status !== 401) {
			throw new Error(`Status inesperados: ok=${res1.status} dup=${resDup.status}/${bodyDup.duplicada} bad=${res401.status}`);
		}
		console.log('  [OK] Self-test webhook HMAC + KV dedupe (Cloudflare Worker)');
	} catch (err) {
		console.error(`  [FALHOU] Self-test Cloudflare Worker: ${err.message}`);
		process.exitCode = 1;
	}
}

const arquivos = listarArquivos(EXAMPLES_DIR);
const temPython = comandoExiste('python3');
const temPhp = comandoExiste('php');
const temRuby = comandoExiste('ruby');

console.log(`Verificando ${arquivos.length} arquivo(s) em examples/...\n`);

for (const arq of arquivos) {
	const rel = relative(RAIZ, arq);
	const ext = extname(arq);

	if (ext === '.mjs') {
		rodar(process.execPath, ['--check', arq], `Node syntax: ${rel}`);
	} else if (ext === '.ts') {
		try {
			const stripped = stripTypeScriptTypes(readFileSync(arq, 'utf8'));
			rodar(process.execPath, ['--input-type=module', '--check'], `TS syntax (strip-types): ${rel}`, {
				input: stripped,
			});
		} catch (err) {
			console.error(`  [FALHOU] TS syntax (${rel}): ${err.message}`);
			process.exitCode = 1;
		}
	} else if (ext === '.py') {
		if (temPython) {
			rodar(
				'python3',
				['-B', '-c', 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read(), filename=sys.argv[1])', arq],
				`Python syntax: ${rel}`,
			);
		}
	} else if (ext === '.sh') {
		rodar('bash', ['-n', arq], `Bash syntax: ${rel}`);
	} else if (ext === '.php') {
		if (temPhp) {
			rodar('php', ['-l', arq], `PHP syntax: ${rel}`);
		}
	} else if (ext === '.rb') {
		if (temRuby) {
			rodar('ruby', ['-c', arq], `Ruby syntax: ${rel}`);
		}
	} else if (ext === '.json') {
		try {
			const parsed = JSON.parse(readFileSync(arq, 'utf8'));
			if (rel.startsWith('examples/n8n/')) {
				if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0 || typeof parsed.connections !== 'object') {
					throw new Error('Workflow n8n sem nodes ou connections válidos.');
				}
			}
			console.log(`  [OK] JSON válido: ${rel}`);
		} catch (err) {
			console.error(`  [FALHOU] JSON inválido (${rel}): ${err.message}`);
			process.exitCode = 1;
		}
	}
}

console.log('\nExecutando self-tests offline...\n');
rodar(process.execPath, ['examples/webhook/verificar-hmac.mjs', '--self-test'], 'Self-test webhook HMAC (Node)');
rodar(
	process.execPath,
	['--experimental-strip-types', 'examples/webhook/nextjs-app-router-route.ts', '--self-test'],
	'Self-test webhook HMAC (Next.js Web Crypto)',
);
await testarCloudflareWorker();
rodar(process.execPath, ['examples/integracoes/stripe-para-nfse.mjs', '--self-test'], 'Self-test Stripe -> NFS-e');

if (temPython) {
	rodar('python3', ['-B', 'examples/webhook/verificar_hmac.py', '--self-test'], 'Self-test webhook HMAC (Python)');
}
if (temPhp) {
	rodar('php', ['examples/php/verificar-webhook.php', '--self-test'], 'Self-test webhook HMAC (PHP)');
}
if (comandoExiste('go')) {
	rodar('go', ['run', 'examples/go/verificar_webhook.go', '--self-test'], 'Self-test webhook HMAC (Go)');
}

if (LIVE_MCP) {
	console.log('\nExecutando smoke tests públicos ao vivo contra https://notas.dev/mcp (sem login)...\n');
	rodar(process.execPath, ['examples/mcp/cliente-mcp-publico.mjs'], 'Live MCP público (Node)');
	if (temPython) {
		rodar('python3', ['-B', 'examples/mcp/cliente_mcp_publico.py'], 'Live MCP público (Python)');
	}
}

if (process.exitCode) {
	console.error('\nVerificação falhou. Confira os erros acima.');
} else {
	console.log('\nTodos os exemplos verificados com sucesso.');
}
