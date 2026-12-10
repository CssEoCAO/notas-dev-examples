#!/usr/bin/env bash
# Instala o servidor MCP remoto do notas.dev no OpenAI Codex CLI.
#
# Sem login: já libera as 4 ferramentas públicas (buscar_servicos, consultar_municipio,
# informacoes, consultar_documentacao) e os 3 MCP Resources (notas-dev://docs/*).
# Com login (OAuth 2.1): libera as 19 ferramentas da conta (emissão em 2 passos, consultas, etc.).
#
# Uso:
#   bash examples/mcp/codex-cli.sh

set -euo pipefail

echo "==> Adicionando servidor MCP notas.dev no Codex CLI..."
codex mcp add notas-dev --url https://notas.dev/mcp

echo "==> Conferindo servidores MCP configurados..."
codex mcp list

echo
echo "Pronto! Teste no Codex perguntando:"
echo "  'Use o MCP notas-dev para buscar o código LC 116 e NBS de licenciamento de software.'"
