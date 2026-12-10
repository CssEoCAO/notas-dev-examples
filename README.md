# notas.dev — Exemplos de API REST, NF-e/NFC-e, Multi-CNPJ, Webhooks, MCP e n8n

> **English summary:** Official starter repository for **[notas.dev](https://notas.dev)** — pay-as-you-go Brazilian fiscal invoicing API & MCP server (**NFS-e** across 5,571 municipalities via SEFIN Nacional or municipal gateways, plus **NF-e/NFC-e/CT-e/MDF-e beta**) using your own A1 digital certificate. **R$ 0.10 per authorized invoice**, no monthly subscription, no per-CNPJ fee, and rejected/sandbox/homologation invoices cost R$ 0.00.
>
> - **MCP Server (Streamable HTTP):** `https://notas.dev/mcp` (4 public no-auth tools + 3 public MCP Resources + 19 OAuth 2.1 / API Key account tools)
> - **REST API Base:** `https://notas.dev/v1` (OpenAPI 3.1 at [`https://notas.dev/openapi.json`](https://notas.dev/openapi.json))
> - **AI / Agent Docs:** [`https://notas.dev/llms.txt`](https://notas.dev/llms.txt) · [`https://notas.dev/llms-full.txt`](https://notas.dev/llms-full.txt) · [`https://notas.dev/skill.md`](https://notas.dev/skill.md)

---

Exemplos prontos, enxutos e sem dependências externas desnecessárias para integrar **NFS-e** (padrão nacional SEFIN e sistemas próprios de prefeitura), **NF-e/NFC-e (beta)**, **onboarding multi-CNPJ para SaaS/ERPs**, **webhooks HMAC-SHA256**, **agentes MCP** e **fluxos n8n** com o **[notas.dev](https://notas.dev)**.

Todos os exemplos foram validados diretamente contra os esquemas Zod/OpenAPI 3.1 da API (`/openapi.json`). Os exemplos de NFS-e e webhooks podem ser testados **sem certificado digital A1 e sem cartão** usando uma chave de teste (`nmcp_test_…`), e os clientes MCP públicos rodam ao vivo **sem login**.

---

## Preço transparente

| Item | Valor |
| --- | --- |
| **NFS-e autorizada** (Nacional ou Prefeitura) | **R$ 0,10** |
| **NF-e / NFC-e / CT-e / MDF-e autorizada** *(beta)* | **R$ 0,10** |
| **Cadastro de CNPJs (multi-empresa)** | **R$ 0,00** *(sem taxa por CNPJ; 50 padrão, expansível para milhares)* |
| **Mensalidade / taxa de adesão** | **R$ 0,00** |
| **Nota rejeitada, validação XSD, prévia, CC-e ou cancelamento** | **R$ 0,00** |
| **Modo de teste (`nmcp_test_`) e homologação real** | **R$ 0,00** |
| **Validade dos créditos** | **Não expiram** (recargas de R$ 10 a R$ 100) |
| **Para começar** | **10 notas grátis** ao cadastrar cartão e ativar reabastecimento automático *(nada é cobrado no cadastro; pode desligar no painel)* |

---

## Catálogo de exemplos

### 1. NFS-e — Cenários fiscais e pós-emissão

| Caminho | O que demonstra |
| --- | --- |
| [`examples/node/emitir-nfse.mjs`](examples/node/emitir-nfse.mjs) | Node.js 20+ (zero deps): emissão idempotente, polling de nota `pendente` e download direto de `/danfse` e `/xml` |
| [`examples/node/testar-cenarios-sandbox.mjs`](examples/node/testar-cenarios-sandbox.mjs) | Exercita todos os centavos mágicos do modo teste (`nmcp_test_`): `,00` autorizada + replay, `,01` rejeitada, `,04` 503 + retry com mesma `Idempotency-Key` e `,03` pendente |
| [`examples/node/nfse-retencoes-e-rtc.mjs`](examples/node/nfse-retencoes-e-rtc.mjs) | Overrides por nota em `configuracao`: LC 116, NBS, **IBS/CBS (Reforma Tributária / RTC)**, `iss_retido`, retenções federais (`irrf`, `pis`, `cofins`, `csll`), endereço do tomador, `--sem-tomador` (`nao_identificado`) e `--homologacao` |
| [`examples/node/nfse-exportacao-exterior.mjs`](examples/node/nfse-exportacao-exterior.mjs) | Exportação de serviços para tomador no exterior: `tomador_tipo: "exterior"`, `tomador_nif`, `endereco_exterior` e bloco `exportacao` (`moeda` BACEN, `valor_moeda`, `comExt`) |
| [`examples/node/cancelar-e-exportar-zip.mjs`](examples/node/cancelar-e-exportar-zip.mjs) | Cancelamento idempotente (`POST /v1/notas/{id}/cancelar`), resumo em `GET /v1/competencias` e download de ZIP síncrono (`GET /v1/notas/zip`) com fallback automático para exportação assíncrona (> 1.000 notas) |
| [`examples/curl/emitir-nfse.sh`](examples/curl/emitir-nfse.sh) | Emissão via `curl` em `POST /v1/notas` com `Idempotency-Key`, chave `nmcp_test_` e download de PDF/XML |
| [`examples/curl/cancelar-e-baixar-zip.sh`](examples/curl/cancelar-e-baixar-zip.sh) | Cancelamento de NFS-e e download em lote ZIP por competência via `curl` |

### 2. NF-e e NFC-e — Nota de produto (beta)

| Caminho | O que demonstra |
| --- | --- |
| [`examples/dfe/emitir-nfe.mjs`](examples/dfe/emitir-nfe.mjs) | Node.js: checa `GET /v1/sefaz/status` e `GET /v1/emitente`, valida XSD sem transmitir (`POST /v1/nfe/validar`), emite em `homologacao`, baixa DANFE/XML + funções de Carta de Correção (CC-e + `procEventoNFe`) e cancelamento |
| [`examples/dfe/emitir-nfce.mjs`](examples/dfe/emitir-nfce.mjs) | Node.js: NFC-e (modelo 65, PDV/balcão) em homologação, helper de configuração de CSC (`PUT /v1/emitente`), validação XSD e download de PDF/XML |
| [`examples/dfe/emitir_nfe.py`](examples/dfe/emitir_nfe.py) | Python 3.10+ stdlib: validação XSD (`POST /v1/nfe/validar`), emissão de NF-e em homologação e download de DANFE/XML |

### 3. Multi-CNPJ & Onboarding programático (SaaS, ERPs e contabilidades)

| Caminho | O que demonstra |
| --- | --- |
| [`examples/multi-cnpj/onboarding-saas.mjs`](examples/multi-cnpj/onboarding-saas.mjs) | Fluxo completo sem tocar na senha do A1: `POST /v1/empresas` → link efêmero **Dropzone A1** (`POST /v1/certificado/convites` + `mensagem_whatsapp`) → helper de upload direto `POST /v1/certificado` → `PATCH /v1/empresa/configuracao` → `GET /v1/prontidao` |
| [`examples/multi-cnpj/monitorar-certificados.mjs`](examples/multi-cnpj/monitorar-certificados.mjs) | Rotina/cron que pagina `GET /v1/empresas`, consulta `GET /v1/certificado` de todos os CNPJs, alerta certificados vencidos ou a ≤ 30 dias e opcionalmente gera convites Dropzone A1 (`--gerar-convites`) |

### 4. Clientes REST em múltiplas linguagens (zero dependências)

| Linguagem | Caminho | O que demonstra |
| --- | --- | --- |
| **TypeScript** | [`examples/typescript/emitir-nfse.ts`](examples/typescript/emitir-nfse.ts) | Cliente fortemente tipado (Node 22+ `--experimental-strip-types` ou `tsx`), retry em `503`/`409` mantendo `Idempotency-Key`, polling e download |
| **Python** | [`examples/python/emitir_nfse.py`](examples/python/emitir_nfse.py) | Python 3.10+ (`urllib`), emissão idempotente, polling e download de PDF/XML |
| **PHP** | [`examples/php/emitir-nfse.php`](examples/php/emitir-nfse.php) | PHP 8.1+ (`ext-curl`, sem Composer), emissão idempotente, `X-Empresa-Id`, polling e download |
| **PHP (Webhook)** | [`examples/php/verificar-webhook.php`](examples/php/verificar-webhook.php) | Verificação HMAC-SHA256 (`hash_hmac` + `hash_equals` + janela 300s) + `--self-test` + endpoint HTTP |
| **Go** | [`examples/go/emitir_nfse.go`](examples/go/emitir_nfse.go) | Go stdlib (`net/http`), retry em `503` com mesma `Idempotency-Key`, polling e download |
| **Go (Webhook)** | [`examples/go/verificar_webhook.go`](examples/go/verificar_webhook.go) | Receptor HTTP + verificação HMAC-SHA256 (`hmac.Equal`, janela 300s, deduplicação) + `--self-test` |
| **C# / .NET 8+** | [`examples/csharp/EmitirNfse.cs`](examples/csharp/EmitirNfse.cs) | `HttpClient` + `System.Text.Json` (sem pacotes NuGet), polling e download de PDF/XML |
| **Ruby 3+** | [`examples/ruby/emitir_nfse.rb`](examples/ruby/emitir_nfse.rb) | `net/http` + `json` (sem gems), polling e download de PDF/XML |

### 5. Webhooks HMAC-SHA256 — Frameworks e gestão pela API

| Caminho | O que demonstra |
| --- | --- |
| [`examples/webhook/verificar-hmac.mjs`](examples/webhook/verificar-hmac.mjs) | Node.js HTTP server + validador `X-Notas-Assinatura`, replay 300s, `timingSafeEqual`, deduplicação `X-Notas-Entrega` e `--self-test` |
| [`examples/webhook/verificar_hmac.py`](examples/webhook/verificar_hmac.py) | Python 3.10+ stdlib (`hmac.compare_digest`, `http.server`) + `--self-test` |
| [`examples/webhook/gerenciar-webhooks.mjs`](examples/webhook/gerenciar-webhooks.mjs) | Gestão completa via API: criar, listar, disparar `webhook.teste`, inspecionar entregas, reenviar falha e rotacionar segredo `whsec_…` |
| [`examples/webhook/nextjs-app-router-route.ts`](examples/webhook/nextjs-app-router-route.ts) | Next.js App Router (`route.ts`) com `await request.text()` + Web Crypto (`crypto.subtle`, compatível com Node e Edge Runtime) + `--self-test` |
| [`examples/webhook/cloudflare-worker.ts`](examples/webhook/cloudflare-worker.ts) | Cloudflare Worker (Web Crypto `crypto.subtle`, deduplicação via KV opcional e `ctx.waitUntil` para responder 200 em < 10s) |
| [`examples/webhook/fastapi_webhook.py`](examples/webhook/fastapi_webhook.py) | FastAPI usando `await request.body()` (bytes crus), `hmac.compare_digest` e `BackgroundTasks` |

### 6. Integrações de pagamento → NFS-e

| Caminho | O que demonstra |
| --- | --- |
| [`examples/integracoes/stripe-para-nfse.mjs`](examples/integracoes/stripe-para-nfse.mjs) | Recebe `invoice.paid` do Stripe (valida `Stripe-Signature` sem deps) e emite NFS-e no notas.dev usando `stripe-inv-<id>` como `Idempotency-Key` (zero duplicidade em retries) + `--self-test` |

### 7. MCP & Agentes de IA (`https://notas.dev/mcp`)

| Caminho | O que demonstra |
| --- | --- |
| [`examples/mcp/cliente-mcp-publico.mjs`](examples/mcp/cliente-mcp-publico.mjs) | Cliente MCP Streamable HTTP em Node.js **sem login**: `initialize`, `tools/list`, `resources/list`, `consultar_municipio`, `buscar_servicos` e `resources/read` ao vivo |
| [`examples/mcp/cliente_mcp_publico.py`](examples/mcp/cliente_mcp_publico.py) | Cliente MCP Streamable HTTP em Python stdlib **sem login** |
| [`examples/mcp/fluxo-dois-passos-mcp.mjs`](examples/mcp/fluxo-dois-passos-mcp.mjs) | Fluxo obrigatório de 2 passos via MCP (`emitir_nota` → prévia + `confirmacao_token` → aprovação humana → `confirmar_emissao`) em homologação |
| [`examples/mcp/claude-code.sh`](examples/mcp/claude-code.sh) | Instalação do servidor MCP + Agent Skill no Claude Code |
| [`examples/mcp/codex-cli.sh`](examples/mcp/codex-cli.sh) | Instalação do servidor MCP no OpenAI Codex CLI |
| [`examples/mcp/cursor-mcp.json`](examples/mcp/cursor-mcp.json) | Configuração pronta para `.cursor/mcp.json` / `~/.cursor/mcp.json` |
| [`examples/mcp/vscode-mcp.json`](examples/mcp/vscode-mcp.json) | Configuração pronta para `.vscode/mcp.json` com `promptString` seguro |
| [`examples/mcp/gemini-cli-settings.json`](examples/mcp/gemini-cli-settings.json) | Configuração pronta para `~/.gemini/settings.json` (com `"httpUrl"`) |

### 8. Workflows n8n importáveis

| Caminho | O que demonstra |
| --- | --- |
| [`examples/n8n/emitir-nfse-workflow.json`](examples/n8n/emitir-nfse-workflow.json) | Webhook de venda paga → `POST /v1/notas` (com `Idempotency-Key`) → download do DANFSe (PDF) |
| [`examples/n8n/webhook-notas-dev-hmac-workflow.json`](examples/n8n/webhook-notas-dev-hmac-workflow.json) | Recebe webhooks do notas.dev (`rawBody`), valida HMAC-SHA256 + janela de 300s, responde 200 e baixa o DANFSe quando `nota.autorizada` |
| [`examples/n8n/ai-agent-mcp-nfse-workflow.json`](examples/n8n/ai-agent-mcp-nfse-workflow.json) | AI Agent conectado ao MCP Client Tool (`https://notas.dev/mcp`, Streamable HTTP) com prompt de confirmação segura em 2 passos |

---

## Instalação MCP em 1 passo

Endpoint Streamable HTTP (stateless, JSON puro — não usa SSE):

```text
https://notas.dev/mcp
```

Sem autenticação, o servidor já libera **4 ferramentas públicas** (`buscar_servicos`, `consultar_municipio`, `informacoes`, `consultar_documentacao`) e **3 MCP Resources** (`notas-dev://docs/skill`, `notas-dev://docs/guia-integracao`, `notas-dev://docs/openapi`). As **19 ferramentas da conta** usam **OAuth 2.1** (com confirmação visual) ou header `X-API-Key: nmcp_…`. Toda emissão pelo MCP exige **2 passos** (`emitir_nota` gera prévia + `confirmacao_token`; `confirmar_emissao` só transmite após seu OK).

### Claude Code
```bash
claude mcp add --transport http notas-dev https://notas.dev/mcp

# Opcional: instalar a Agent Skill oficial no projeto
mkdir -p .claude/skills/notas-dev && \
  curl -sSL https://notas.dev/skill.md -o .claude/skills/notas-dev/SKILL.md
```

### OpenAI Codex CLI
```bash
codex mcp add notas-dev --url https://notas.dev/mcp
```

### Cursor (`~/.cursor/mcp.json` ou `.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "notas-dev": {
      "url": "https://notas.dev/mcp"
    }
  }
}
```

### VS Code / GitHub Copilot (`.vscode/mcp.json`)
```json
{
  "servers": {
    "notas-dev": {
      "type": "http",
      "url": "https://notas.dev/mcp"
    }
  }
}
```

### Gemini CLI (`~/.gemini/settings.json`) e Google Antigravity
No Gemini CLI, use `"httpUrl"` (não `"url"`, que tenta SSE legado):
```json
{
  "mcpServers": {
    "notas-dev": {
      "httpUrl": "https://notas.dev/mcp"
    }
  }
}
```
No **Google Antigravity**, adicione o servidor MCP remoto apontando para `https://notas.dev/mcp` (Streamable HTTP).

### ChatGPT e Claude.ai
- **ChatGPT:** ative o **Modo de desenvolvedor** em *Configurações › Aplicativos e conectores › Configurações avançadas*, crie o conector com URL `https://notas.dev/mcp` e autenticação **OAuth**.
- **Claude.ai:** em *Configurações › Conectores › Adicionar conector personalizado*, informe nome **notas.dev** e URL `https://notas.dev/mcp`, depois clique em **Conectar**.

---

## Modo de teste sem certificado A1 (`nmcp_test_`)

Gere uma chave `nmcp_test_…` em [notas.dev/app/chaves](https://notas.dev/app/chaves) (grátis, sem cartão e sem certificado A1) e controle o desfecho simulado pelos **centavos** de `valor`:

| Centavos de `valor` | Desfecho simulado em `POST /v1/notas` |
| --- | --- |
| `,00` (ou demais) | `201` com `nota.status = "emitida"` e `"teste": true` |
| `,01` ou `,02` | `201` com `nota.status = "rejeitada"` e motivo em `nota.erro` |
| `,03` | `201` com `nota.status = "pendente"` (~1 min até autorizar e disparar webhook) |
| `,04` | `503 emissor_indisponivel` (repetir com a mesma `Idempotency-Key` autoriza sem duplicar) |

> **Atenção:** `nmcp_test_` é exclusiva da API REST (`/v1/notas` e `/v1/webhooks`). No `/mcp` e nas rotas de NF-e/NFC-e/CT-e/MDF-e, ela retorna `403 chave_de_teste`. Para testar NF-e/NFC-e ou NFS-e real sem valor fiscal, use chave de produção com `"ambiente": "homologacao"`.

---

## Regras importantes da API `/v1`

1. **`Idempotency-Key` obrigatória na emissão** (`POST /v1/notas` e `POST /v1/{nfe,nfce,cte,mdfe}`, 8 a 128 caracteres, escopo por empresa). O cache de replay dura **30 dias** (`idempotency-replayed: true`) e o vínculo no emissor é permanente — nunca gere chave nova em retry. Cancelamento, CC-e, Encerramento e Inutilização também aceitam `Idempotency-Key` opcional.
2. **Multi-CNPJ sempre no cabeçalho `X-Empresa-Id`** (`emp_…` ou CNPJ de 14 dígitos). Nunca envie `empresa_id` no corpo JSON da API REST (devolve `400 empresa_no_header`).
3. **Downloads diretos com API Key:** use `GET /v1/notas/{id}/{danfse,xml}`, `GET /v1/{nfe,nfce,cte,mdfe}/{id}/{pdf,xml}` e `GET /v1/{tipo}/{id}/eventos/{evento_id}/xml` (stream HTTP `200` direto de `notas.dev`, sem redirect externo). Os campos `danfse_url`/`xml_url` da NFS-e são links de sessão do painel web.

---

## Verificação local dos exemplos

Rode a suíte local (zero dependências, Node.js 22+ e Python 3.10+) para conferir sintaxe, JSONs e todos os self-tests HMAC:

```bash
node scripts/verificar-exemplos.mjs

# Opcional: inclui testes somente leitura ao vivo no MCP público (https://notas.dev/mcp):
node scripts/verificar-exemplos.mjs --live-mcp
```

---

## Documentação para humanos e agentes

- Referência completa: [https://notas.dev/docs](https://notas.dev/docs)
- Arquitetura multi-CNPJ (SaaS/ERPs): [https://notas.dev/para-saas](https://notas.dev/para-saas)
- OpenAPI 3.1: [https://notas.dev/openapi.json](https://notas.dev/openapi.json)
- Índice para LLMs (`llms.txt`): [https://notas.dev/llms.txt](https://notas.dev/llms.txt)
- Guia completo em Markdown (`llms-full.txt`): [https://notas.dev/llms-full.txt](https://notas.dev/llms-full.txt)
- Agent Skill (`skill.md`): [https://notas.dev/skill.md](https://notas.dev/skill.md)
- Guias por cliente MCP: [https://notas.dev/mcp](https://notas.dev/mcp)
- Cobertura de municípios: [https://notas.dev/cobertura](https://notas.dev/cobertura)

## Licença

MIT — veja [LICENSE](LICENSE).
