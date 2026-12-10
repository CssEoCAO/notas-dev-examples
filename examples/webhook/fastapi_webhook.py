"""
Receptor de webhooks do notas.dev com FastAPI (Python 3.10+).

Boas práticas demonstradas:
  - Lê os bytes crus (`await request.body()`) ANTES do `json.loads()` para não invalidar o HMAC
  - Usa `hmac.compare_digest` e janela de replay de 300 segundos
  - Deduplica pelo header `X-Notas-Entrega`
  - Responde HTTP 200 imediatamente (< 10s) delegando tarefas lentas (download de PDF/envio de e-mail)
    para `BackgroundTasks`

Instalação:
  pip install fastapi uvicorn

Execução:
  WEBHOOK_SECRET="whsec_seu_segredo" uvicorn examples.webhook.fastapi_webhook:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import time

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request

TOLERANCIA_SEGUNDOS = 300
RE_ASSINATURA = re.compile(r"^t=(\d+),v1=([0-9a-f]+)$")
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "")

app = FastAPI(title="Receptor de Webhooks notas.dev")

# Em produção, persista os IDs de entrega (X-Notas-Entrega) no banco ou Redis.
ENTREGAS_PROCESSADAS: set[str] = set()


def verificar_assinatura(segredo: str, cabecalho: str | None, corpo_cru: bytes) -> bool:
    if not segredo or not cabecalho:
        return False
    match = RE_ASSINATURA.match(cabecalho.strip())
    if not match:
        return False

    t_str, v1 = match.groups()
    if abs(time.time() - int(t_str)) > TOLERANCIA_SEGUNDOS:
        return False

    esperado = hmac.new(
        segredo.encode("utf-8"),
        f"{t_str}.".encode("utf-8") + corpo_cru,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(v1, esperado)


def processar_evento_em_background(evento: str, payload: dict) -> None:
    if evento == "nota.autorizada":
        nota = payload.get("nota") or {}
        print(f"[bg] NFS-e autorizada: nota_id={nota.get('nota_id')} numero={nota.get('nfse_numero')}")
    elif evento == "nota.rejeitada":
        nota = payload.get("nota") or {}
        print(f"[bg] NFS-e rejeitada (sem cobrança): nota_id={nota.get('nota_id')} erro={nota.get('erro')}")
    elif evento.startswith("dfe."):
        doc = payload.get("documento") or {}
        print(f"[bg] DF-e {evento}: id={doc.get('id')} status={doc.get('status')}")


@app.post("/webhooks/notas-dev")
async def receber_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_notas_assinatura: str | None = Header(default=None),
    x_notas_evento: str = Header(default=""),
    x_notas_entrega: str = Header(default=""),
) -> dict:
    if not WEBHOOK_SECRET:
        raise HTTPException(status_code=500, detail="WEBHOOK_SECRET não configurado")

    corpo_cru = await request.body()
    if not verificar_assinatura(WEBHOOK_SECRET, x_notas_assinatura, corpo_cru):
        raise HTTPException(status_code=401, detail="Assinatura HMAC inválida ou expirada")

    if x_notas_entrega and x_notas_entrega in ENTREGAS_PROCESSADAS:
        return {"ok": True, "duplicada": True}

    payload = json.loads(corpo_cru.decode("utf-8"))
    if x_notas_entrega:
        ENTREGAS_PROCESSADAS.add(x_notas_entrega)

    background_tasks.add_task(processar_evento_em_background, x_notas_evento, payload)
    return {"ok": True}
