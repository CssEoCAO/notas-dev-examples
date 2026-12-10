/**
 * Pós-emissão de NFS-e na API REST do notas.dev:
 *  1. Cancelar uma NFS-e (`POST /v1/notas/{id}/cancelar`) com `Idempotency-Key` opcional
 *     (cancelamento custa R$ 0,00; o crédito da emissão autorizada não volta).
 *  2. Listar resumo mensal por competência (`GET /v1/competencias`).
 *  3. Baixar pacote ZIP da competência para contabilidade:
 *     - Tenta o download síncrono `GET /v1/notas/zip` (até 1.000 notas)
 *     - Se a competência tiver > 1.000 notas (`413 lote_muito_grande`), cai automaticamente
 *       no fluxo assíncrono: `POST /v1/notas/zip/exportar` -> polling `GET /v1/notas/zip/exportacao`
 *       -> `GET /v1/notas/zip/arquivo`.
 *
 * Uso (cancelar uma nota — funciona também em modo teste `nmcp_test_`):
 *   NOTAS_API_KEY="nmcp_..." node examples/node/cancelar-e-exportar-zip.mjs cancelar 1234 "Servico cancelado a pedido do tomador"
 *
 * Uso (listar competências e baixar ZIP — exige chave de produção):
 *   NOTAS_API_KEY="nmcp_..." node examples/node/cancelar-e-exportar-zip.mjs zip 2026-12 ambos
 */

import { writeFile } from 'node:fs/promises';

const BASE_URL = (process.env.NOTAS_BASE_URL || 'https://notas.dev/v1').replace(/\/$/, '');
const API_KEY = process.env.NOTAS_API_KEY || '';
const EMPRESA_ID = process.env.NOTAS_EMPRESA_ID || '';

if (!API_KEY) {
	console.error('Defina NOTAS_API_KEY (ex.: nmcp_... de https://notas.dev/app/chaves).');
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

async function cancelarNota(notaId, motivo, codigoMotivo = 1) {
	// `codigo_motivo`: 1 = Erro na emissão (padrão), 2 = Serviço não prestado, 4 = Outros.
	const idempotencyKey = `cancelar-nfse-${notaId}`;
	const res = await fetch(`${BASE_URL}/notas/${notaId}/cancelar`, {
		method: 'POST',
		headers: headersComuns({
			'Content-Type': 'application/json',
			'Idempotency-Key': idempotencyKey,
		}),
		body: JSON.stringify({ motivo, codigo_motivo: codigoMotivo }),
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}
	console.log('Cancelamento aceito:', {
		nota_id: Number(notaId),
		replayed: res.headers.get('idempotency-replayed') === 'true',
		resposta: dados,
	});
}

async function listarCompetencias() {
	const res = await fetch(`${BASE_URL}/competencias?tipo_periodo=competencia`, {
		headers: headersComuns(),
	});
	const dados = await res.json();
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} (${dados.error ?? 'erro'}): ${dados.detail ?? JSON.stringify(dados)}`);
	}
	return dados.competencias;
}

async function baixarZipCompetencia(competencia, formato = 'ambos') {
	const qs = new URLSearchParams({ competencia, formato, tipo_periodo: 'competencia' });
	const destino = `notas-${competencia}-${formato}.zip`;

	console.log(`==> Tentando download síncrono GET /v1/notas/zip?${qs}...`);
	const resSync = await fetch(`${BASE_URL}/notas/zip?${qs}`, { headers: headersComuns() });

	if (resSync.ok) {
		const bytes = Buffer.from(await resSync.arrayBuffer());
		await writeFile(destino, bytes);
		console.log(`ZIP salvo (síncrono): ${destino} (${bytes.length} bytes)`);
		return;
	}

	const erroSync = await resSync.json().catch(() => ({}));
	if (resSync.status !== 413 && erroSync.error !== 'lote_muito_grande') {
		throw new Error(
			`HTTP ${resSync.status} (${erroSync.error ?? 'erro'}): ${erroSync.detail ?? JSON.stringify(erroSync)}`,
		);
	}

	console.log('==> Competência acima de 1.000 notas. Iniciando exportação assíncrona...');
	const resStart = await fetch(`${BASE_URL}/notas/zip/exportar`, {
		method: 'POST',
		headers: headersComuns({ 'Content-Type': 'application/json' }),
		body: JSON.stringify({ competencia, formato, tipo_periodo: 'competencia' }),
	});
	const inicio = await resStart.json();
	if (!resStart.ok) {
		throw new Error(`HTTP ${resStart.status} ao iniciar ZIP: ${inicio.detail ?? inicio.error}`);
	}

	let estado = inicio;
	for (let i = 1; i <= 60 && estado.status === 'gerando'; i++) {
		console.log(`   [exportação ${i}/60] ${estado.feitas ?? 0}/${estado.total ?? '?'} notas empacotadas...`);
		await dormir(3000);
		const resPoll = await fetch(`${BASE_URL}/notas/zip/exportacao?${qs}`, {
			headers: headersComuns(),
		});
		estado = await resPoll.json();
		if (!resPoll.ok) {
			throw new Error(`HTTP ${resPoll.status} ao consultar exportação: ${estado.detail ?? estado.error}`);
		}
	}

	if (estado.status !== 'pronto') {
		throw new Error(`Exportação terminou em status "${estado.status}": ${estado.erro ?? 'sem detalhes'}`);
	}

	const resArq = await fetch(`${BASE_URL}/notas/zip/arquivo?${qs}`, { headers: headersComuns() });
	if (!resArq.ok) {
		throw new Error(`HTTP ${resArq.status} ao baixar ZIP pronto: ${await resArq.text()}`);
	}
	const bytes = Buffer.from(await resArq.arrayBuffer());
	await writeFile(destino, bytes);
	console.log(`ZIP salvo (assíncrono): ${destino} (${bytes.length} bytes)`);
}

async function main() {
	const [comando, arg1, arg2] = process.argv.slice(2);

	if (comando === 'cancelar') {
		if (!arg1 || !arg2) {
			console.error('Uso: node examples/node/cancelar-e-exportar-zip.mjs cancelar <nota_id> "<motivo>"');
			process.exit(1);
		}
		await cancelarNota(arg1, arg2);
		return;
	}

	if (comando === 'zip') {
		const competencias = await listarCompetencias();
		console.log('Competências da empresa:', competencias.slice(0, 6));
		const competenciaAlvo = arg1 || competencias[0]?.competencia;
		if (!competenciaAlvo) {
			console.log('Nenhuma competência emitida encontrada para exportar.');
			return;
		}
		await baixarZipCompetencia(competenciaAlvo, arg2 || 'ambos');
		return;
	}

	console.log('Comandos disponíveis:');
	console.log('  cancelar <nota_id> "<motivo>"          Cancela uma NFS-e com Idempotency-Key');
	console.log('  zip [YYYY-MM] [ambos|xml|pdf]          Lista competências e baixa o ZIP do mês');
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
