#!/usr/bin/env python3
"""
Emissão de NFS-e na API REST do notas.dev (/v1/notas) com Python 3.10+ (apenas biblioteca padrão).

Recursos demonstrados:
  - Autenticação Bearer (compatível com chave de teste nmcp_test_ sem certificado A1)
  - Idempotency-Key obrigatória (8–128 chars) + detecção de replay (idempotency-replayed)
  - Header opcional X-Empresa-Id para contas multi-CNPJ (nunca no corpo JSON)
  - Polling automático para status "pendente"
  - Download direto de DANFSe (PDF) e XML em /v1/notas/{id}/danfse e /xml

Uso:
  export NOTAS_API_KEY="nmcp_test_sua_chave_aqui"
  python3 examples/python/emitir_nfse.py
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
        # Multi-CNPJ vai SEMPRE no cabeçalho X-Empresa-Id (nunca no JSON).
        headers["X-Empresa-Id"] = EMPRESA_ID
    if extras:
        headers.update(extras)
    return headers


def request_json(
    method: str,
    path: str,
    body: dict | None = None,
    extra_headers: dict[str, str] | None = None,
) -> tuple[dict, dict[str, str]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = build_headers(extra_headers)
    if data is not None:
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(f"{BASE_URL}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return payload, resp_headers
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            err = json.loads(raw)
            msg = f"{err.get('error', 'erro')}: {err.get('detail', raw)}"
        except json.JSONDecodeError:
            msg = raw
        raise RuntimeError(f"HTTP {exc.code} em {method} {path} -> {msg}") from exc


def download_file(path: str, dest: Path) -> int:
    req = urllib.request.Request(f"{BASE_URL}{path}", headers=build_headers(), method="GET")
    with urllib.request.urlopen(req, timeout=30) as resp:
        content = resp.read()
    dest.write_bytes(content)
    return len(content)


def main() -> int:
    if not API_KEY:
        print(
            "Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).",
            file=sys.stderr,
        )
        return 1

    idempotency_key = os.environ.get("IDEMPOTENCY_KEY", "pedido-py-1042-2026-12")
    payload = {
        "tomador_doc": "11222333000181",
        "tomador_razao": "Acme Digital LTDA",
        "valor": "150.00",  # Em modo teste (nmcp_test_), ,03 simula pendente e ,01/,02 rejeição
        "competencia": "2026-12",
        "discriminacao": "Desenvolvimento e manutencao de software - Pedido #1042",
    }

    resp, resp_headers = request_json(
        "POST",
        "/notas",
        body=payload,
        extra_headers={"Idempotency-Key": idempotency_key},
    )
    nota = resp["nota"]
    replayed = resp_headers.get("idempotency-replayed") == "true"
    print(f"Emissão recebida: nota_id={nota['nota_id']} status={nota['status']} replayed={replayed}")

    # Polling simples quando a prefeitura/SEFIN responde "pendente".
    # Em produção, prefira cadastrar um webhook em /v1/webhooks para evitar polling contínuo.
    for tentativa in range(1, 16):
        if nota["status"] != "pendente":
            break
        print(f"[polling {tentativa}/15] Nota {nota['nota_id']} pendente; aguardando 5s...")
        time.sleep(5)
        consulta, _ = request_json("GET", f"/notas/{nota['nota_id']}")
        nota = consulta["nota"]

    print(
        json.dumps(
            {
                "nota_id": nota["nota_id"],
                "status": nota["status"],
                "nfse_numero": nota.get("nfse_numero"),
                "chave_acesso": nota.get("chave_acesso"),
                "erro": nota.get("erro"),
            },
            ensure_ascii=False,
            indent=2,
        )
    )

    if nota["status"] == "emitida":
        pdf_path = Path(f"nfse-{nota['nota_id']}.pdf")
        xml_path = Path(f"nfse-{nota['nota_id']}.xml")
        pdf_size = download_file(f"/notas/{nota['nota_id']}/danfse", pdf_path)
        xml_size = download_file(f"/notas/{nota['nota_id']}/xml", xml_path)
        print(f"Documentos salvos: {pdf_path} ({pdf_size} bytes) e {xml_path} ({xml_size} bytes)")
        return 0

    if nota["status"] == "rejeitada":
        print(f"Nota rejeitada (sem cobrança): {nota.get('erro')}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
