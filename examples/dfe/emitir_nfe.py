#!/usr/bin/env python3
"""
Validação XSD e emissão de NF-e (modelo 55, beta) em homologação com Python 3.10+ (apenas stdlib).

Fluxo:
  1. GET  /v1/emitente       -> confere cadastro fiscal do emitente (IE, CRT, validade A1)
  2. POST /v1/nfe/validar    -> valida montagem + assinatura + XSD sem transmitir e sem gastar número
  3. POST /v1/nfe            -> transmite em ambiente="homologacao" (grátis, exige chave nmcp_...)
  4. GET  /v1/nfe/{id}/pdf   -> baixa DANFE (HTTP 200 direto)
  5. GET  /v1/nfe/{id}/xml   -> baixa procNFe XML (HTTP 200 direto)

Uso:
  export NOTAS_API_KEY="nmcp_sua_chave_producao"
  python3 examples/dfe/emitir_nfe.py
  # Ou apenas validar o XSD sem transmitir:
  python3 examples/dfe/emitir_nfe.py --so-validar
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = os.environ.get("NOTAS_BASE_URL", "https://notas.dev/v1").rstrip("/")
API_KEY = os.environ.get("NOTAS_API_KEY", "")
EMPRESA_ID = os.environ.get("NOTAS_EMPRESA_ID", "")


def build_headers(extras: dict[str, str] | None = None) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "User-Agent": "notas-dev-examples-python/1.0",
    }
    if EMPRESA_ID:
        headers["X-Empresa-Id"] = EMPRESA_ID
    if extras:
        headers.update(extras)
    return headers


def request_json(
    method: str,
    path: str,
    body: dict | None = None,
    extra_headers: dict[str, str] | None = None,
) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = build_headers(extra_headers)
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{BASE_URL}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} em {method} {path} -> {raw}") from exc


def download_file(path: str, dest: Path) -> int:
    req = urllib.request.Request(f"{BASE_URL}{path}", headers=build_headers(), method="GET")
    with urllib.request.urlopen(req, timeout=45) as resp:
        content = resp.read()
    dest.write_bytes(content)
    return len(content)


def build_nfe_payload() -> dict:
    return {
        "ambiente": "homologacao",
        "natureza_operacao": "VENDA DE MERCADORIA",
        "tipo": "saida",
        "finalidade": "normal",
        "consumidor_final": True,
        "presenca": 2,
        "destinatario": {
            "cnpj": "11222333000181",
            "nome": "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL",
            "ind_ie": 9,
            "endereco": {
                "logradouro": "Avenida Paulista",
                "numero": "1000",
                "bairro": "Bela Vista",
                "codigo_municipio": 3550308,
                "municipio": "Sao Paulo",
                "uf": "SP",
                "cep": "01310100",
            },
        },
        "itens": [
            {
                "codigo": "SKU-PY-01",
                "descricao": "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL",
                "ncm": "84716052",
                "cfop": "5102",
                "unidade": "UN",
                "quantidade": 1,
                "valor_unitario": "129.90",
            }
        ],
        "pagamentos": [{"forma": "pix", "valor": "129.90"}],
        "transporte": {"modalidade_frete": 9},
    }


def main() -> int:
    if not API_KEY or API_KEY.startswith("nmcp_test_"):
        print(
            "Defina NOTAS_API_KEY com sua chave de produção (nmcp_...). NF-e usa ambiente='homologacao'.",
            file=sys.stderr,
        )
        return 1

    so_validar = "--so-validar" in sys.argv

    emitente = request_json("GET", "/emitente")["emitente"]
    print(f"Emitente pronto={emitente.get('pronto')} uf={emitente.get('uf')} crt={emitente.get('crt')}")

    pedido = build_nfe_payload()
    validacao = request_json("POST", "/nfe/validar", body=pedido)
    print(f"Validação XSD OK (numero_previsto={validacao.get('numero_previsto')})")

    if so_validar:
        return 0

    idem_key = os.environ.get("IDEMPOTENCY_KEY", f"nfe-py-{int(time.time())}")
    doc = request_json(
        "POST",
        "/nfe",
        body=pedido,
        extra_headers={"Idempotency-Key": idem_key},
    )["documento"]
    print(
        json.dumps(
            {
                "id": doc["id"],
                "status": doc["status"],
                "numero": doc.get("numero"),
                "chave": doc.get("chave"),
                "protocolo": doc.get("protocolo"),
            },
            ensure_ascii=False,
            indent=2,
        )
    )

    if doc["status"] == "autorizada":
        pdf_path = Path(f"danfe-{doc['id']}.pdf")
        xml_path = Path(f"nfe-{doc['id']}.xml")
        pdf_size = download_file(f"/nfe/{doc['id']}/pdf", pdf_path)
        xml_size = download_file(f"/nfe/{doc['id']}/xml", xml_path)
        print(f"Arquivos salvos: {pdf_path} ({pdf_size} bytes) e {xml_path} ({xml_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
