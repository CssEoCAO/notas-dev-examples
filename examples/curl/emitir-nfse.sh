#!/usr/bin/env bash
# Exemplo de emissão de NFS-e na API REST do notas.dev (/v1/notas) com curl.
#
# Use uma chave de teste (nmcp_test_...) gerada em https://notas.dev/app/chaves
# para testar sem certificado A1 e sem cobrança:
#   - centavos ,00 -> autorizada (status: "emitida")
#   - centavos ,01 ou ,02 -> rejeitada (status: "rejeitada", motivo em nota.erro)
#   - centavos ,03 -> pendente (~1 min até autorizar e disparar webhook)
#   - centavos ,04 -> 503 emissor_indisponivel (repita com a MESMA Idempotency-Key)
#
# Uso:
#   export NOTAS_API_KEY="nmcp_test_sua_chave_aqui"
#   # Opcional (contas multi-CNPJ com chave multi-empresa):
#   # export NOTAS_EMPRESA_ID="emp_..."
#   bash examples/curl/emitir-nfse.sh

set -euo pipefail

BASE_URL="${NOTAS_BASE_URL:-https://notas.dev/v1}"
API_KEY="${NOTAS_API_KEY:-nmcp_test_sua_chave_aqui}"
IDEMPOTENCY_KEY="${IDEMPOTENCY_KEY:-pedido-1042-2026-12}"

if [[ "$API_KEY" == "nmcp_test_sua_chave_aqui" ]]; then
  echo "Aviso: defina NOTAS_API_KEY com sua chave (ex.: nmcp_test_... de https://notas.dev/app/chaves)." >&2
  exit 1
fi

EXTRA_HEADERS=()
if [[ -n "${NOTAS_EMPRESA_ID:-}" ]]; then
  # Multi-CNPJ vai SEMPRE no header X-Empresa-Id (nunca no corpo JSON).
  EXTRA_HEADERS+=(-H "X-Empresa-Id: ${NOTAS_EMPRESA_ID}")
fi

echo "==> Emitindo NFS-e (Idempotency-Key: ${IDEMPOTENCY_KEY})..."
RESPOSTA=$(curl -sS -X POST "${BASE_URL}/notas" \
  -H "Authorization: Bearer ${API_KEY}" \
  -H "Idempotency-Key: ${IDEMPOTENCY_KEY}" \
  -H "Content-Type: application/json" \
  "${EXTRA_HEADERS[@]}" \
  -d '{
    "tomador_doc": "11222333000181",
    "tomador_razao": "Acme Digital LTDA",
    "valor": "150.00",
    "competencia": "2026-12",
    "discriminacao": "Desenvolvimento e manutencao de software - Pedido #1042"
  }')

echo "${RESPOSTA}"

# Se jq estiver instalado, consulta e baixa PDF/XML quando a nota sair emitida.
if command -v jq >/dev/null 2>&1; then
  NOTA_ID=$(echo "${RESPOSTA}" | jq -r '.nota.nota_id // empty')
  STATUS=$(echo "${RESPOSTA}" | jq -r '.nota.status // empty')

  if [[ -n "${NOTA_ID}" && "${STATUS}" == "emitida" ]]; then
    echo "==> Nota ${NOTA_ID} autorizada. Baixando DANFSe (PDF) e XML..."
    curl -sSfL -H "Authorization: Bearer ${API_KEY}" "${EXTRA_HEADERS[@]}" \
      "${BASE_URL}/notas/${NOTA_ID}/danfse" -o "nfse-${NOTA_ID}.pdf"
    curl -sSfL -H "Authorization: Bearer ${API_KEY}" "${EXTRA_HEADERS[@]}" \
      "${BASE_URL}/notas/${NOTA_ID}/xml" -o "nfse-${NOTA_ID}.xml"
    echo "==> Arquivos salvos: nfse-${NOTA_ID}.pdf e nfse-${NOTA_ID}.xml"
  elif [[ -n "${NOTA_ID}" ]]; then
    echo "==> Nota ${NOTA_ID} com status '${STATUS}'. Consulte com:"
    echo "    curl -H \"Authorization: Bearer \$NOTAS_API_KEY\" \"${BASE_URL}/notas/${NOTA_ID}\""
  fi
fi
