#!/usr/bin/env bash
# Instala o servidor MCP do notas.dev e a Agent Skill oficial no Claude Code.
#
# Modo 1 (padrão — OAuth loopback ou acesso público sem login às 4 tools + 3 resources):
#   bash examples/mcp/claude-code.sh
#
# Modo 2 (com chave de API de produção gerada em https://notas.dev/app/chaves):
#   NOTAS_API_KEY="nmcp_sua_chave_aqui" bash examples/mcp/claude-code.sh
#
# Nota: chaves de teste (nmcp_test_) funcionam apenas na API REST (/v1/notas), não no /mcp.

set -euo pipefail

if [[ -n "${NOTAS_API_KEY:-}" ]]; then
  echo "==> Adicionando notas.dev ao Claude Code com X-API-Key..."
  claude mcp add --transport http notas-dev https://notas.dev/mcp \
    --header "X-API-Key: ${NOTAS_API_KEY}"
else
  echo "==> Adicionando notas.dev ao Claude Code (OAuth 2.1 loopback + 4 tools públicas sem login)..."
  claude mcp add --transport http notas-dev https://notas.dev/mcp
fi

echo "==> Instalando a Agent Skill oficial em .claude/skills/notas-dev/SKILL.md..."
mkdir -p .claude/skills/notas-dev
curl -sSL https://notas.dev/skill.md -o .claude/skills/notas-dev/SKILL.md

echo "Pronto! No Claude Code, teste perguntando: 'Consulte no notas.dev se Campinas/SP usa Emissor Nacional.'"
