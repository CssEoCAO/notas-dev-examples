# notas.dev — Exemplos de API REST, Webhooks, MCP e n8n

> **English summary:** Official starter repository for **[notas.dev](https://notas.dev)** — pay-as-you-go Brazilian fiscal invoicing API & MCP server (**NFS-e** across 5,571 municipalities via SEFIN Nacional or municipal gateways, plus **NF-e/NFC-e beta**) using your own A1 digital certificate. **R$ 0.10 per authorized invoice**, no monthly subscription, rejected/sandbox/homologation invoices cost R$ 0.00.
>
> - **MCP Server (Streamable HTTP):** `https://notas.dev/mcp` (4 public no-auth tools + 3 public MCP Resources + 19 OAuth 2.1 / API Key account tools)
> - **REST API Base:** `https://notas.dev/v1` (OpenAPI 3.1 at [`https://notas.dev/openapi.json`](https://notas.dev/openapi.json))
> - **AI / Agent Docs:** [`https://notas.dev/llms.txt`](https://notas.dev/llms.txt) · [`https://notas.dev/llms-full.txt`](https://notas.dev/llms-full.txt) · [`https://notas.dev/skill.md`](https://notas.dev/skill.md)

---

Exemplos prontos, enxutos e sem dependências externas desnecessárias para emitir **NFS-e** (padrão nacional SEFIN e sistemas próprios de prefeitura) e integrar o **[notas.dev](https://notas.dev)** no seu backend, agente de IA ou fluxo n8n.

Todos os exemplos foram conferidos diretamente contra o contrato OpenAPI 3.1 (`/openapi.json`) e podem ser testados **sem certificado digital A1 e sem cartão** usando uma chave de teste (`nmcp_test_…`).

---

## Preço transparente

| Item | Valor |
| --- | --- |
| **NFS-e autorizada** (Nacional ou Prefeitura) | **R$ 0,10** |
| **NF-e / NFC-e autorizada** *(beta)* | **R$ 0,10** |
| **Mensalidade / taxa de adesão** | **R$ 0,00** |
| **Nota rejeitada, prévia ou cancelamento** | **R$ 0,00** |
| **Modo de teste (`nmcp_test_`) e homologação** | **R$ 0,00** |
| **Validade dos créditos** | **Não expiram** (recargas de R$ 10 a R$ 100) |
| **Para começar** | **10 notas grátis** ao cadastrar cartão e ativar reabastecimento automático *(nada é cobrado no cadastro; pode desligar no painel)* |

---

## Instalação MCP em 1 passo

Endpoint Streamable HTTP (stateless, JSON puro — não usa SSE):

```text
https://notas.dev/mcp
```

Sem autenticação, o servidor já libera **4 ferramentas públicas** (`buscar_servicos`, `consultar_municipio`, `informacoes`, `consultar_documentacao`) e **3 MCP Resources** (`notas-dev://docs/skill`, `notas-dev://docs/guia-integracao`, `notas-dev://docs/openapi`). As **19 ferramentas da conta** usam **OAuth 2.1** (com confirmação visual) ou header `X-API-Key: nmcp_…`. Toda emissão pelo MCP exige **2 passos** (`emitir_nota` gera prévia + `confirmacao_token`; `confirmar_emissao` só transmite após seu OK).

### Claude Code
```bash
# Via OAuth loopback (ou sem login para docs e consultas públicas)
claude mcp add --transport http notas-dev https://notas.dev/mcp

# Opcional: instalar a Agent Skill oficial no projeto
mkdir -p .claude/skills/notas-dev && \
  curl -sSL https://notas.dev/skill.md -o .claude/skills/notas-dev/SKILL.md
```
> Veja também [`examples/mcp/claude-code.sh`](examples/mcp/claude-code.sh).

### Cursor
Salve em `~/.cursor/mcp.json` (global) ou `.cursor/mcp.json` (por projeto) — arquivo pronto em [`examples/mcp/cursor-mcp.json`](examples/mcp/cursor-mcp.json):
```json
{
  "mcpServers": {
    "notas-dev": {
      "url": "https://notas.dev/mcp"
    }
  }
}
```

### VS Code (GitHub Copilot)
Salve em `.vscode/mcp.json` (atenção: usa `"servers"` e `"type": "http"`) — arquivo pronto com `inputs` seguro em [`examples/mcp/vscode-mcp.json`](examples/mcp/vscode-mcp.json):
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

### OpenAI Codex CLI
```bash
codex mcp add notas-dev --url https://notas.dev/mcp
```

### ChatGPT (Apps e conectores)
1. Ative o **Modo de desenvolvedor** em **Configurações › Aplicativos e conectores › Configurações avançadas**.
2. Em **Aplicativos e conectores › Criar**, informe o nome **notas.dev**, URL `https://notas.dev/mcp` e autenticação **OAuth**.
3. O servidor declara `securitySchemes` por ferramenta (`4 noauth + 19 oauth2`), liberando consultas públicas sem vincular conta e pedindo OAuth apenas sob demanda.

### Claude.ai (web, desktop e app)
1. Abra **Configurações › Conectores › Adicionar conector personalizado**.
2. Nome: **notas.dev** · URL: `https://notas.dev/mcp`.
3. Salve e clique em **Conectar** para concluir o OAuth 2.1.

### Gemini CLI e Google Antigravity
No Gemini CLI (`~/.gemini/settings.json`), use `"httpUrl"` (não `"url"`, que tenta SSE legado):
```json
{
  "mcpServers": {
    "notas-dev": {
      "httpUrl": "https://notas.dev/mcp"
    }
  }
}
```
No **Google Antigravity**, adicione o servidor MCP remoto apontando para `https://notas.dev/mcp` (Streamable HTTP) e opcionalmente baixe a skill: `curl -sSL https://notas.dev/skill.md -o SKILL.md`.

### n8n
- **Para agentes conversacionais (AI Agent):** use o nó **MCP Client Tool** com Transport **HTTP Streamable** (`https://notas.dev/mcp`) e OAuth 2.1 ou Header Auth (`X-API-Key`).
- **Para fluxos automáticos sem humano (pagamento → nota → PDF):** use o nó **HTTP Request** em `POST https://notas.dev/v1/notas` com `Idempotency-Key`. Importe o workflow pronto em [`examples/n8n/emitir-nfse-workflow.json`](examples/n8n/emitir-nfse-workflow.json).

---

## Estrutura dos exemplos

| Caminho | O que demonstra |
| --- | --- |
| [`examples/curl/emitir-nfse.sh`](examples/curl/emitir-nfse.sh) | Emissão via `curl` em `POST /v1/notas` com `Idempotency-Key`, chave `nmcp_test_`, consulta e download de PDF/XML |
| [`examples/node/emitir-nfse.mjs`](examples/node/emitir-nfse.mjs) | Node.js 20+ (zero dependências, `fetch` nativo): emissão, polling de nota `pendente` e download direto de `/danfse` e `/xml` |
| [`examples/python/emitir_nfse.py`](examples/python/emitir_nfse.py) | Python 3.10+ (stdlib `urllib`, zero dependências): emissão idempotente, polling e download de PDF/XML |
| [`examples/webhook/verificar-hmac.mjs`](examples/webhook/verificar-hmac.mjs) | Servidor HTTP + validador `X-Notas-Assinatura` (`t=<unix>,v1=<hmac-sha256>`), proteção contra replay (300 s), `timingSafeEqual` e deduplicação via `X-Notas-Entrega` |
| [`examples/mcp/claude-code.sh`](examples/mcp/claude-code.sh) | Instalação do servidor MCP + Agent Skill no Claude Code |
| [`examples/mcp/cursor-mcp.json`](examples/mcp/cursor-mcp.json) | Configuração pronta para `.cursor/mcp.json` / `~/.cursor/mcp.json` |
| [`examples/mcp/vscode-mcp.json`](examples/mcp/vscode-mcp.json) | Configuração pronta para `.vscode/mcp.json` com `promptString` seguro |
| [`examples/n8n/emitir-nfse-workflow.json`](examples/n8n/emitir-nfse-workflow.json) | Workflow n8n importável: Webhook → `POST /v1/notas` → Download do DANFSe (PDF) |

---

## Modo de teste sem certificado A1 (`nmcp_test_`)

Gere uma chave `nmcp_test_…` em [notas.dev/app/chaves](https://notas.dev/app/chaves) (grátis, sem cartão e sem certificado A1) e controle o desfecho simulado pelos **centavos** de `valor`:

| Centavos de `valor` | Desfecho simulado em `POST /v1/notas` |
| --- | --- |
| `,00` (ou demais) | `201` com `nota.status = "emitida"` e `"teste": true` |
| `,01` ou `,02` | `201` com `nota.status = "rejeitada"` e motivo em `nota.erro` |
| `,03` | `201` com `nota.status = "pendente"` (~1 min até autorizar e disparar webhook) |
| `,04` | `503 emissor_indisponivel` (repetir com a mesma `Idempotency-Key` autoriza sem duplicar) |

> **Atenção:** `nmcp_test_` é exclusiva da API REST (`/v1/notas` e `/v1/webhooks`). No `/mcp`, ela retorna `403 chave_de_teste`. Para testar NF-e/NFC-e ou NFS-e real sem valor fiscal, use chave de produção com `"ambiente": "homologacao"`.

---

## Regras importantes da API `/v1`

1. **`Idempotency-Key` obrigatória em `POST /v1/notas`** (8 a 128 caracteres, escopo por empresa). O cache de replay dura **30 dias** (`idempotency-replayed: true`) e o vínculo no emissor é permanente — nunca gere chave nova em retry.
2. **Multi-CNPJ sempre no cabeçalho `X-Empresa-Id`** (`emp_…` ou CNPJ de 14 dígitos). Nunca envie `empresa_id` no corpo JSON da API REST (devolve `400 empresa_no_header`).
3. **Downloads diretos com API Key:** use `GET /v1/notas/{id}/danfse` e `GET /v1/notas/{id}/xml` (stream HTTP `200` direto de `notas.dev`, sem redirect externo). Os campos `danfse_url`/`xml_url` do JSON são links de sessão do painel web.

---

## Documentação para humanos e agentes

- Referência completa: [https://notas.dev/docs](https://notas.dev/docs)
- OpenAPI 3.1: [https://notas.dev/openapi.json](https://notas.dev/openapi.json)
- Índice para LLMs (`llms.txt`): [https://notas.dev/llms.txt](https://notas.dev/llms.txt)
- Guia completo em Markdown (`llms-full.txt`): [https://notas.dev/llms-full.txt](https://notas.dev/llms-full.txt)
- Agent Skill (`skill.md`): [https://notas.dev/skill.md](https://notas.dev/skill.md)
- Guias por cliente MCP: [https://notas.dev/mcp](https://notas.dev/mcp)
- Cobertura de municípios: [https://notas.dev/cobertura](https://notas.dev/cobertura)

## Licença

MIT — veja [LICENSE](LICENSE).
