#!/usr/bin/env python3
"""
Verificação da assinatura HMAC-SHA256 dos webhooks do notas.dev em Python 3.10+ (apenas stdlib).

Contrato oficial (https://notas.dev/docs#webhooks):
  - Header `X-Notas-Assinatura`: `t=<unix_segundos>,v1=<hex_hmac_sha256>`
  - Mensagem assinada: `<t>.<corpo_cru>` com o segredo `whsec_...`
  - Tolerância de replay recomendada: 300 segundos (5 minutos)
  - Header `X-Notas-Evento`: nota.autorizada | nota.rejeitada | nota.cancelada | dfe.* | webhook.teste
  - Header `X-Notas-Entrega`: ID único da entrega para deduplicação (at-least-once)

Self-test local (sem abrir porta):
  python3 examples/webhook/verificar_hmac.py --self-test

Subir receptor local:
  WEBHOOK_SECRET="whsec_seu_segredo" PORT=3000 python3 examples/webhook/verificar_hmac.py
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

TOLERANCIA_SEGUNDOS = 300
RE_ASSINATURA = re.compile(r"^t=(\d+),v1=([0-9a-f]+)$")


def verificar_assinatura_notas_dev(
    segredo: str,
    cabecalho: str | None,
    corpo_cru: bytes,
    agora_segundos: float | None = None,
) -> bool:
    """Confere `X-Notas-Assinatura` sobre os bytes crus recebidos ANTES de `json.loads()`."""
    if not segredo or not cabecalho:
        return False
    match = RE_ASSINATURA.match(cabecalho.strip())
    if not match:
        return False

    t_str, v1 = match.groups()
    agora = time.time() if agora_segundos is None else agora_segundos
    if abs(agora - int(t_str)) > TOLERANCIA_SEGUNDOS:
        return False

    mensagem = f"{t_str}.".encode("utf-8") + corpo_cru
    esperado = hmac.new(segredo.encode("utf-8"), mensagem, hashlib.sha256).hexdigest()
    return hmac.compare_digest(v1, esperado)


def rodar_self_test() -> int:
    segredo = "whsec_exemplo_python_local"
    agora = int(time.time())
    corpo = json.dumps(
        {
            "id": "ent_py000000000000000000000000000000",
            "evento": "nota.autorizada",
            "criado_em": datetime.fromtimestamp(agora, tz=timezone.utc).isoformat(),
            "nota": {"nota_id": 1284, "status": "emitida", "valor": "150.00"},
        },
        separators=(",", ":"),
    ).encode("utf-8")

    def assinar(ts: int, payload: bytes) -> str:
        sig = hmac.new(segredo.encode("utf-8"), f"{ts}.".encode("utf-8") + payload, hashlib.sha256).hexdigest()
        return f"t={ts},v1={sig}"

    valido = assinar(agora, corpo)
    antigo = assinar(agora - 600, corpo)

    checks = [
        verificar_assinatura_notas_dev(segredo, valido, corpo, agora),
        not verificar_assinatura_notas_dev(segredo, valido, corpo + b" ", agora),
        not verificar_assinatura_notas_dev(segredo, antigo, corpo, agora),
        not verificar_assinatura_notas_dev("whsec_outro", valido, corpo, agora),
    ]
    if not all(checks):
        print(f"Self-test falhou: {checks}", file=sys.stderr)
        return 1

    print("Self-test Python OK: assinatura válida aceita; corpo alterado, replay > 300s e segredo errado rejeitados.")
    return 0


def subir_servidor() -> int:
    segredo = os.environ.get("WEBHOOK_SECRET", "")
    porta = int(os.environ.get("PORT", "3000"))
    if not segredo:
        print('Defina WEBHOOK_SECRET="whsec_..." ou rode com --self-test.', file=sys.stderr)
        return 1

    # Em produção, persista X-Notas-Entrega no banco ou Redis para deduplicação.
    entregas_processadas: set[str] = set()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/webhooks/notas-dev":
                self._responder(404, {"error": "not_found"})
                return

            tamanho = int(self.headers.get("Content-Length", "0"))
            corpo_cru = self.rfile.read(tamanho)
            assinatura = self.headers.get("X-Notas-Assinatura")
            evento = self.headers.get("X-Notas-Evento", "")
            entrega_id = self.headers.get("X-Notas-Entrega", "")

            if not verificar_assinatura_notas_dev(segredo, assinatura, corpo_cru):
                self._responder(401, {"error": "assinatura_invalida"})
                return

            if entrega_id and entrega_id in entregas_processadas:
                self._responder(200, {"ok": True, "duplicada": True})
                return

            payload = json.loads(corpo_cru.decode("utf-8"))
            if entrega_id:
                entregas_processadas.add(entrega_id)

            print(f"[webhook] evento={evento} entrega={entrega_id} modo={payload.get('modo', 'producao')}")
            self._responder(200, {"ok": True})

        def _responder(self, status: int, corpo: dict) -> None:
            raw = json.dumps(corpo).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = HTTPServer(("127.0.0.1", porta), Handler)
    print(f"Receptor de webhooks notas.dev ouvindo em http://127.0.0.1:{porta}/webhooks/notas-dev")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        raise SystemExit(rodar_self_test())
    raise SystemExit(subir_servidor())
