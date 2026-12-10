/**
 * Exercita todos os cenários do modo de teste (`nmcp_test_`) da API REST do notas.dev
 * sem certificado digital A1 e sem custo (R$ 0,00).
 *
 * Cenários demonstrados com os centavos mágicos de `valor`:
 *  1. `GET /v1/saldo` -> saldo simulado (`ambiente: "teste"`, `teste: true`)
 *  2. Valor terminando em `,00` -> `201` com `nota.status = "emitida"` + prova de replay
 *     com a MESMA `Idempotency-Key` (`idempotency-replayed: true`)
 *  3. Valor terminando em `,01` -> `201` com `nota.status = "rejeitada"` (sem cobrança)
 *  4. Valor terminando em `,04` -> `503 emissor_indisponivel` seguido de retry com a
 *     MESMA `Idempotency-Key` -> autoriza sem duplicar nota
 *  5. Valor terminando em `,03` -> `201` com `nota.status = "pendente"` (autoriza em ~1 min;
 *     passe `--aguardar-pendente` para esperar o polling concluir)
 *
 * Uso:
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node examples/node/testar-cenarios-sandbox.mjs
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node examples/node/testar-cenarios-sandbox.mjs --aguardar-pendente
 */

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';
const AGUARDAR_PENDENTE = process.argv.includes('--aguardar-pendente');

if (!API_KEY) {
	console.error('Defina NOTAS_API_KEY com uma chave de teste (nmcp_test_...) gerada em https://notas.dev/app/chaves.');
	process.exit(1);
}

if (!API_KEY.startsWith('nmcp_test_')) {
	console.error(
		'Trava de segurança: este roteiro exige uma chave de teste (prefixo nmcp_test_) para nunca emitir notas reais em produção.',
	);
	process.exit(1);
}

function headersComuns(extras = {}) {
	return {
		Authorization: `Bearer ${API_KEY}`,
		...(EMPRESA_ID ? { 'X-Empresa-Id': EMPRESA_ID } : {}),
		...extras,
	};
}

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requisitar(metodo, caminho, { body, headers } = {}) {
	const res = await fetch(`${BASE_URL}${caminho}`, {
		method: metodo,
		headers: headersComuns({
			...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
			...headers,
		}),
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const dados = await res.json();
	return { status: res.status, ok: res.ok, headers: res.headers, dados };
}

function payloadBase(valor, sufixo) {
	return {
		tomador_doc: '11222333000181',
		tomador_razao: 'Acme Digital LTDA',
		valor,
		competencia: '2026-12',
		discriminacao: `Teste automatizado sandbox (${sufixo})`,
	};
}

async function main() {
	const execucao = Date.now().toString(36);

	console.log('1) Consultando GET /v1/saldo no modo de teste...');
	const saldo = await requisitar('GET', '/saldo');
	console.log('   Saldo simulado:', saldo.dados);

	console.log('\n2) Emissão autorizada (,00) + prova de replay com a mesma Idempotency-Key...');
	const chaveOk = `sandbox-ok-${execucao}`;
	const primeira = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': chaveOk },
		body: payloadBase('100.00', 'autorizada'),
	});
	const replay = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': chaveOk },
		body: payloadBase('100.00', 'autorizada'),
	});
	console.log('   1ª chamada:', {
		http: primeira.status,
		nota_id: primeira.dados.nota?.nota_id,
		status: primeira.dados.nota?.status,
		replayed: primeira.headers.get('idempotency-replayed') === 'true',
	});
	console.log('   2ª chamada (mesma chave):', {
		http: replay.status,
		nota_id: replay.dados.nota?.nota_id,
		replayed: replay.headers.get('idempotency-replayed') === 'true',
	});

	console.log('\n3) Emissão rejeitada (,01 — sem cobrança)...');
	const rejeitada = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': `sandbox-rej-${execucao}` },
		body: payloadBase('100.01', 'rejeitada'),
	});
	console.log('   Resultado:', {
		http: rejeitada.status,
		nota_id: rejeitada.dados.nota?.nota_id,
		status: rejeitada.dados.nota?.status,
		erro: rejeitada.dados.nota?.erro,
	});

	console.log('\n4) Simulação de 503 emissor_indisponivel (,04) + retry idempotente...');
	const chaveRetry = `sandbox-503-${execucao}`;
	const tentativa1 = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': chaveRetry },
		body: payloadBase('100.04', 'retry-503'),
	});
	console.log('   1ª tentativa:', { http: tentativa1.status, error: tentativa1.dados.error });

	// Regra de ouro: em 503 ou timeout, SEMPRE repita com a MESMA Idempotency-Key.
	const tentativa2 = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': chaveRetry },
		body: payloadBase('100.04', 'retry-503'),
	});
	console.log('   2ª tentativa (MESMA Idempotency-Key):', {
		http: tentativa2.status,
		nota_id: tentativa2.dados.nota?.nota_id,
		status: tentativa2.dados.nota?.status,
	});

	console.log('\n5) Nota pendente (,03 — autoriza em ~1 min)...');
	const pendente = await requisitar('POST', '/notas', {
		headers: { 'Idempotency-Key': `sandbox-pend-${execucao}` },
		body: payloadBase('100.03', 'pendente'),
	});
	let nota = pendente.dados.nota;
	console.log('   Resposta inicial:', {
		http: pendente.status,
		nota_id: nota?.nota_id,
		status: nota?.status,
	});

	if (AGUARDAR_PENDENTE && nota?.status === 'pendente') {
		for (let i = 1; i <= 15 && nota.status === 'pendente'; i++) {
			console.log(`   [polling ${i}/15] aguardando autorização simulada...`);
			await dormir(5000);
			const consulta = await requisitar('GET', `/notas/${nota.nota_id}`);
			nota = consulta.dados.nota;
		}
		console.log('   Desfecho após polling:', {
			nota_id: nota?.nota_id,
			status: nota?.status,
			nfse_numero: nota?.nfse_numero,
		});
	} else {
		console.log('   Dica: rode com --aguardar-pendente ou cadastre um webhook de teste em POST /v1/webhooks.');
	}
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
