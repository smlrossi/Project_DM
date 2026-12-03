"""
Project DM — Servidor Web Didático (aiohttp + Azure OpenAI)
-----------------------------------------------------------
Serve os arquivos estáticos da pasta frontend/ (index.html, style.css, script.js)
e expõe os endpoints:
  - GET  /api/health : verifica se as variáveis do .env estão configuradas
  - POST /api/chat   : envia o prompt para a Responses API com streaming SSE
"""

import json
import os
from pathlib import Path

from aiohttp import web
from azure.ai.projects.aio import AIProjectClient
from azure.identity.aio import DefaultAzureCredential, get_bearer_token_provider
from dotenv import load_dotenv
from openai import AsyncOpenAI

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR / "frontend"
INSTRUCTIONS_FILE = BASE_DIR / "agent-char-maker-inst.txt"


def load_instructions() -> str:
    """Lê as instruções do Escriba de Heróis a partir do arquivo de texto."""
    return INSTRUCTIONS_FILE.read_text(encoding="utf-8")


def sse_event(payload: dict) -> bytes:
    """Formata um dicionário Python como evento Server-Sent Events (SSE)."""
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")


async def index_handler(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(FRONTEND_DIR / "index.html")


async def health_handler(request: web.Request) -> web.Response:
    configured = bool(
        request.app.get("openai_client") and request.app.get("model_deployment")
    )
    return web.json_response({"status": "ok", "configured": configured})


async def chat_handler(request: web.Request) -> web.StreamResponse:
    """Recebe a mensagem do usuário e transmite a resposta em tempo real (SSE)."""
    try:
        body = await request.json()
    except json.JSONDecodeError:
        return web.json_response({"error": "JSON inválido."}, status=400)

    message = str(body.get("message", "")).strip()
    previous_response_id = body.get("previous_response_id") or None

    if not message:
        return web.json_response({"error": "Digite uma mensagem."}, status=400)

    async_client: AsyncOpenAI | None = request.app.get("openai_client")
    model_deployment: str | None = request.app.get("model_deployment")
    instructions: str = request.app["instructions"]

    if not async_client or not model_deployment:
        return web.json_response(
            {
                "error": (
                    "Variáveis do .env não configuradas "
                    "(PROJECT_ENDPOINT/MODEL_DEPLOYMENT_NAME ou "
                    "AZURE_OPENAI_ENDPOINT/MODEL_DEPLOYMENT)."
                )
            },
            status=500,
        )

    response = web.StreamResponse(
        status=200,
        reason="OK",
        headers={
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )
    await response.prepare(request)

    try:
        create_kwargs = {
            "model": model_deployment,
            "instructions": instructions,
            "input": message,
            "stream": True,
        }
        # Só envia previous_response_id quando já existe um ID anterior (não aceita null)
        if previous_response_id:
            create_kwargs["previous_response_id"] = previous_response_id

        stream = await async_client.responses.create(**create_kwargs)

        last_response_id = previous_response_id
        async for event in stream:
            if event.type == "response.output_text.delta":
                await response.write(
                    sse_event({"type": "delta", "delta": event.delta})
                )
            elif event.type == "response.completed":
                last_response_id = event.response.id

        await response.write(
            sse_event({"type": "done", "response_id": last_response_id})
        )
    except Exception as exc:
        await response.write(sse_event({"type": "error", "error": str(exc)}))

    await response.write_eof()
    return response


async def setup_clients(app: web.Application) -> None:
    """Inicializa o cliente AsyncOpenAI usando DefaultAzureCredential."""
    load_dotenv(BASE_DIR / ".env")
    project_endpoint = os.getenv("PROJECT_ENDPOINT")
    azure_openai_endpoint = os.getenv("AZURE_OPENAI_ENDPOINT")
    deployment = os.getenv("MODEL_DEPLOYMENT_NAME") or os.getenv("MODEL_DEPLOYMENT")

    app["model_deployment"] = deployment
    app["instructions"] = load_instructions()
    app["project_client"] = None
    app["credential"] = None
    app["openai_client"] = None

    if not deployment:
        return

    if project_endpoint:
        credential = DefaultAzureCredential()
        project_client = AIProjectClient(
            endpoint=project_endpoint,
            credential=credential,
        )
        app["credential"] = credential
        app["project_client"] = project_client
        app["openai_client"] = project_client.get_openai_client()
    elif azure_openai_endpoint:
        credential = DefaultAzureCredential()
        token_provider = get_bearer_token_provider(
            credential, "https://ai.azure.com/.default"
        )
        app["credential"] = credential
        app["openai_client"] = AsyncOpenAI(
            base_url=azure_openai_endpoint,
            api_key=token_provider,
        )


async def cleanup_clients(app: web.Application) -> None:
    """Fecha os clientes assíncronos ao encerrar o servidor."""
    openai_client = app.get("openai_client")
    if openai_client is not None:
        await openai_client.close()

    project_client = app.get("project_client")
    if project_client is not None:
        await project_client.close()

    credential = app.get("credential")
    if credential is not None:
        await credential.close()


def create_app() -> web.Application:
    app = web.Application()
    app.on_startup.append(setup_clients)
    app.on_cleanup.append(cleanup_clients)

    app.router.add_get("/", index_handler)
    app.router.add_get("/api/health", health_handler)
    app.router.add_post("/api/chat", chat_handler)
    # Serve style.css e script.js diretamente da pasta frontend/
    app.router.add_static("/", FRONTEND_DIR)

    return app


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8000"))
    print(f"Project DM rodando em http://127.0.0.1:{port}")
    web.run_app(create_app(), host="127.0.0.1", port=port)
