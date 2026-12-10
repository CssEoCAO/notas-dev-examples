#!/usr/bin/env python3
"""
Cliente MCP Streamable HTTP (JSON-RPC 2.0) em Python 3.10+ (apenas stdlib, zero dependências).

Conecta direto em `https://notas.dev/mcp` SEM LOGIN e SEM API KEY para consultar:
  - Cobertura fiscal de qualquer município brasileiro (`consultar_municipio`)
  - Correlação oficial LC 116 -> NBS -> IBS/CBS (`buscar_servicos`)
  - Informações públicas de preço e limites (`informacoes`)
  - MCP Resources oficiais (`notas-dev://docs/skill`, `guia-integracao`, `openapi`)

Uso (funciona imediatamente sem credenciais):
  python3 examples/mcp/cliente_mcp_publico.py
  python3 examples/mcp/cliente_mcp_publico.py "Curitiba" PR "software"
"""

from __future__ import annotations

import json
import os
import sys
import urllib.request

MCP_URL = os.environ.get("NOTAS_MCP_URL", "https://notas.dev/mcp")
_NEXT_ID = 1


def rpc_mcp(method: str, params: dict | None = None, extra_headers: dict[str, str] | None = None) -> dict:
    global _NEXT_ID
    body = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": _NEXT_ID,
            "method": method,
            "params": params or {},
        }
    ).encode("utf-8")
    _NEXT_ID += 1

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "notas-dev-examples-python-mcp/1.0",
    }
    if extra_headers:
        headers.update(extra_headers)

    req = urllib.request.Request(MCP_URL, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        envelope = json.loads(resp.read().decode("utf-8"))

    if "error" in envelope:
        err = envelope["error"]
        raise RuntimeError(f"JSON-RPC {err.get('code')}: {err.get('message')}")
    return envelope["result"]


def main() -> int:
    cidade = sys.argv[1] if len(sys.argv) > 1 else "Campinas"
    uf = sys.argv[2] if len(sys.argv) > 2 else "SP"
    termo_servico = sys.argv[3] if len(sys.argv) > 3 else "software"

    init = rpc_mcp(
        "initialize",
        {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "notas-dev-examples-python", "version": "1.0.0"},
        },
    )
    print(f"Conectado: {init['serverInfo']} (protocolo {init['protocolVersion']})")

    resources = rpc_mcp("resources/list")["resources"]
    print("MCP Resources públicos:", [r["uri"] for r in resources])

    res_mun = rpc_mcp("tools/call", {"name": "consultar_municipio", "arguments": {"nome": cidade, "uf": uf}})
    dados_mun = json.loads(res_mun["content"][0]["text"])
    print(f"\nMunicípio ({cidade}/{uf}):")
    print(json.dumps(dados_mun.get("municipios", [dados_mun])[0], ensure_ascii=False, indent=2))

    res_srv = rpc_mcp(
        "tools/call",
        {"name": "buscar_servicos", "arguments": {"busca": termo_servico, "limite": 3}},
    )
    dados_srv = json.loads(res_srv["content"][0]["text"])
    print(f"\nServiços LC 116 / NBS para '{termo_servico}':")
    print(json.dumps(dados_srv.get("itens", dados_srv), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
