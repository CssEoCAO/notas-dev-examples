/**
 * Cliente TypeScript tipado para emissão de NFS-e no notas.dev (/v1/notas), zero dependências.
 *
 * Compatível nativamente com Node.js 22+ (`node --experimental-strip-types`) ou `npx tsx`:
 *   NOTAS_API_KEY="nmcp_test_sua_chave" node --experimental-strip-types examples/typescript/emitir-nfse.ts
 *
 * Recursos demonstrados:
 *  - Tipos estritos alinhados ao OpenAPI 3.1 (`https://notas.dev/openapi.json`)
 *  - Retry automático em `503 emissor_indisponivel` e `409 emissao_em_andamento` preservando
 *    a MESMA `Idempotency-Key` (nunca duplica nota)
 *  - Seleção multi-CNPJ pelo header `X-Empresa-Id` (nunca no corpo JSON)
 *  - Polling de nota `pendente` e download direto de DANFSe (PDF) e XML (HTTP 200 sem redirect)
 */

import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export type StatusNota = 'emitida' | 'rejeitada' | 'pendente' | 'cancelada' | 'erro';

export interface EmitirNotaRequest {
	tomador_id?: string;
	tomador_doc?: string;
	tomador_razao?: string;
	tomador_tipo?: '' | 'exterior' | 'nao_identificado';
	tomador_pais?: string;
	valor: string | number;
	competencia?: string;
	discriminacao: string;
	ambiente?: 'producao' | 'homologacao';
}

export interface NotaResumo {
	nota_id: number;
	status: StatusNota;
	ambiente?: 'producao' | 'homologacao';
	sem_valor_fiscal?: boolean;
	nfse_numero: string | null;
	chave_acesso: string | null;
	erro: string | null;
	tomador_razao: string | null;
	valor: string | null;
	competencia: string | null;
	emitida_em?: string | null;
}

export interface ErroApi {
	error: string;
	detail: string;
}

export class NotasDevError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, detail: string) {
		super(`HTTP ${status} (${code}): ${detail}`);
		this.name = 'NotasDevError';
		this.status = status;
		this.code = code;
	}
}

export class NotasDevClient {
	private readonly baseUrl: string;
	private readonly apiKey: string;
	private readonly empresaId?: string;

	constructor(opcoes: { apiKey: string; baseUrl?: string; empresaId?: string }) {
		this.apiKey = opcoes.apiKey;
		this.baseUrl = (opcoes.baseUrl || 'https://notas.dev/v1').replace(/\/$/, '');
		this.empresaId = opcoes.empresaId || undefined;
	}

	private headers(extras: Record<string, string> = {}): Record<string, string> {
		return {
			Authorization: `Bearer ${this.apiKey}`,
			...(this.empresaId ? { 'X-Empresa-Id': this.empresaId } : {}),
			...extras,
		};
	}

	async emitirNotaComRetry(
		idempotencyKey: string,
		payload: EmitirNotaRequest,
		{ tentativasMax = 3, esperaBaseMs = 2000 } = {},
	): Promise<{ nota: NotaResumo; replayed: boolean }> {
		for (let tentativa = 1; tentativa <= tentativasMax; tentativa++) {
			const res = await fetch(`${this.baseUrl}/notas`, {
				method: 'POST',
				headers: this.headers({
					'Content-Type': 'application/json',
					'Idempotency-Key': idempotencyKey,
				}),
				body: JSON.stringify(payload),
			});

			const dados = (await res.json()) as { ok?: true; nota?: NotaResumo } & Partial<ErroApi>;
			if (res.ok && dados.nota) {
				return {
					nota: dados.nota,
					replayed: res.headers.get('idempotency-replayed') === 'true',
				};
			}

			const retentavel =
				res.status === 503 || (res.status === 409 && dados.error === 'emissao_em_andamento');
			if (retentavel && tentativa < tentativasMax) {
				const espera = esperaBaseMs * tentativa;
				console.warn(
					`[retry ${tentativa}/${tentativasMax}] HTTP ${res.status} (${dados.error}); repetindo com a MESMA Idempotency-Key em ${espera}ms...`,
				);
				await new Promise((r) => setTimeout(r, espera));
				continue;
			}

			throw new NotasDevError(
				res.status,
				dados.error ?? 'erro_desconhecido',
				dados.detail ?? JSON.stringify(dados),
			);
		}
		throw new Error('Limite de tentativas excedido.');
	}

	async consultarNota(notaId: number): Promise<NotaResumo> {
		const res = await fetch(`${this.baseUrl}/notas/${notaId}`, { headers: this.headers() });
		const dados = (await res.json()) as { ok?: true; nota?: NotaResumo } & Partial<ErroApi>;
		if (!res.ok || !dados.nota) {
			throw new NotasDevError(res.status, dados.error ?? 'erro', dados.detail ?? 'Falha ao consultar nota');
		}
		return dados.nota;
	}

	async baixarDocumento(notaId: number, tipo: 'danfse' | 'xml'): Promise<Buffer> {
		const res = await fetch(`${this.baseUrl}/notas/${notaId}/${tipo}`, { headers: this.headers() });
		if (!res.ok) {
			throw new NotasDevError(res.status, 'download_falhou', await res.text());
		}
		return Buffer.from(await res.arrayBuffer());
	}
}

async function main(): Promise<void> {
	const apiKey = process.env.NOTAS_API_KEY || '';
	if (!apiKey) {
		console.error('Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).');
		process.exit(1);
	}

	const client = new NotasDevClient({
		apiKey,
		baseUrl: process.env.NOTAS_BASE_URL,
		empresaId: process.env.NOTAS_EMPRESA_ID,
	});

	const idempotencyKey = process.env.IDEMPOTENCY_KEY || 'pedido-ts-1042-2026-12';
	const { nota: inicial, replayed } = await client.emitirNotaComRetry(idempotencyKey, {
		tomador_doc: '11222333000181',
		tomador_razao: 'Acme Digital LTDA',
		valor: '150.00', // Em nmcp_test_, ",04" testa o retry automático de 503 com a mesma chave
		competencia: '2026-12',
		discriminacao: 'Assinatura de software SaaS - Pedido #1042',
	});

	console.log('Emissão recebida:', { nota_id: inicial.nota_id, status: inicial.status, replayed });

	let nota = inicial;
	for (let i = 1; i <= 15 && nota.status === 'pendente'; i++) {
		console.log(`[polling ${i}/15] Nota ${nota.nota_id} pendente...`);
		await new Promise((r) => setTimeout(r, 5000));
		nota = await client.consultarNota(nota.nota_id);
	}

	if (nota.status === 'emitida') {
		const [pdf, xml] = await Promise.all([
			client.baixarDocumento(nota.nota_id, 'danfse'),
			client.baixarDocumento(nota.nota_id, 'xml'),
		]);
		await writeFile(`nfse-${nota.nota_id}.pdf`, pdf);
		await writeFile(`nfse-${nota.nota_id}.xml`, xml);
		console.log(`Salvo: nfse-${nota.nota_id}.pdf (${pdf.length} bytes) e nfse-${nota.nota_id}.xml (${xml.length} bytes)`);
	} else if (nota.status === 'rejeitada') {
		console.error(`Nota rejeitada (sem cobrança): ${nota.erro}`);
		process.exitCode = 1;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	});
}
