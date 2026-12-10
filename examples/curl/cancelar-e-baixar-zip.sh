#!/usr/bin/env bash
# Cancelamento de NFS-e e download em lote (ZIP por competência) via curl no notas.dev.
#
# Exemplos de uso:
#   # Cancelar nota (funciona em produção e também em modo teste nmcp_test_):
#   NOTAS_API_KEY="nmcp_..." bash examples/curl/cancelar-e-baixar-zip.sh cancelar 1234 "Erro no valor informado"
#
#   # Listar competências e baixar ZIP (exige chave de produção):
#   NOTAS_API_KEY="nmcp_..." bash examples/curl/cancelar-e-baixar-zip.sh zip 2026-12 ambos

set -euo pipefail

BASE_URL="${NOTAS_BASE_URL:-https://notas.dev/v1}"
API_KEY="${NOTAS_API_KEY:-}"
COMANDO="${1:-}"

if [[ -z "${API_KEY}" ]]; then
  echo "Defina NOTAS_API_KEY (gere uma chave em https://notas.dev/app/chaves)." >&2
  exit 1
fi

EXTRA_HEADERS=()
if [[ -n "${NOTAS_EMPRESA_ID:-}" ]]; then
  EXTRA_HEADERS+=(-H "X-Empresa-Id: ${NOTAS_EMPRESA_ID}")
fi

case "${COMANDO}" in
  cancelar)
    NOTA_ID="${2:?Informe o nota_id (ex.: 1234)}"
    MOTIVO="${3:?Informe o motivo com pelo menos 5 caracteres}"
    CODIGO_MOTIVO="${4:-1}" # 1=Erro na emissão, 2=Serviço não prestado, 4=Outros

    echo "==> Cancelando NFS-e ${NOTA_ID}..."
    if command -v jq >/dev/null 2>&1; then
      PAYLOAD=$(jq -n --arg motivo "${MOTIVO}" --argjson codigo "${CODIGO_MOTIVO}" \
        '{motivo: $motivo, codigo_motivo: $codigo}')
    else
      MOTIVO_ESCAPADO="${MOTIVO//\\/\\\\}"
      MOTIVO_ESCAPADO="${MOTIVO_ESCAPADO//\"/\\\"}"
      PAYLOAD="{\"motivo\": \"${MOTIVO_ESCAPADO}\", \"codigo_motivo\": ${CODIGO_MOTIVO}}"
    fi
    curl -sS -X POST "${BASE_URL}/notas/${NOTA_ID}/cancelar" \
      -H "Authorization: Bearer ${API_KEY}" \
      -H "Idempotency-Key: cancelar-nfse-${NOTA_ID}" \
      -H "Content-Type: application/json" \
      "${EXTRA_HEADERS[@]}" \
      -d "${PAYLOAD}"
    echo
    ;;

  zip)
    COMPETENCIA="${2:?Informe a competência YYYY-MM (ex.: 2026-12)}"
    FORMATO="${3:-ambos}" # ambos | xml | pdf
    ARQUIVO="notas-${COMPETENCIA}-${FORMATO}.zip"

    echo "==> Listando resumo de competências..."
    curl -sS -H "Authorization: Bearer ${API_KEY}" "${EXTRA_HEADERS[@]}" \
      "${BASE_URL}/competencias?tipo_periodo=competencia"
    echo

    echo "==> Baixando ZIP síncrono (até 1.000 notas) para ${ARQUIVO}..."
    HTTP_CODE=$(curl -sS -w "%{http_code}" -o "${ARQUIVO}" \
      -H "Authorization: Bearer ${API_KEY}" "${EXTRA_HEADERS[@]}" \
      "${BASE_URL}/notas/zip?competencia=${COMPETENCIA}&formato=${FORMATO}&tipo_periodo=competencia")

    if [[ "${HTTP_CODE}" == "200" ]]; then
      echo "==> ZIP salvo em ${ARQUIVO}"
    elif [[ "${HTTP_CODE}" == "413" ]]; then
      rm -f "${ARQUIVO}"
      echo "==> Mais de 1.000 notas na competência. Use o fluxo assíncrono:"
      echo "    1) POST ${BASE_URL}/notas/zip/exportar  (body: {\"competencia\":\"${COMPETENCIA}\",\"formato\":\"${FORMATO}\"})"
      echo "    2) GET  ${BASE_URL}/notas/zip/exportacao?competencia=${COMPETENCIA}&formato=${FORMATO}"
      echo "    3) GET  ${BASE_URL}/notas/zip/arquivo?competencia=${COMPETENCIA}&formato=${FORMATO} -o ${ARQUIVO}"
    else
      echo "Erro HTTP ${HTTP_CODE}:" >&2
      cat "${ARQUIVO}" >&2
      rm -f "${ARQUIVO}"
      exit 1
    fi
    ;;

  *)
    echo "Uso:"
    echo "  bash examples/curl/cancelar-e-baixar-zip.sh cancelar <nota_id> \"<motivo>\" [1|2|4]"
    echo "  bash examples/curl/cancelar-e-baixar-zip.sh zip <YYYY-MM> [ambos|xml|pdf]"
    exit 1
    ;;
esac
