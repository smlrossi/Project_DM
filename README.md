# Project DM — Escriba de Heróis

Interface web temática de masmorra (pedra escura com duas tochas laterais) e servidor Python para o chatbot **Escriba de Heróis**, especialista em criação de personagens de **D&D 5ª Edição** (regras de 2014 e 2024).

## Estrutura do Projeto

- `frontend/`
  - `index.html`: estrutura HTML da interface (sem JavaScript inline e sem frameworks).
  - `style.css`: estilo de masmorra com parede de pedra escura e tochas animadas em CSS puro.
  - `script.js`: comunicação com a API via `fetch` + streaming SSE, controle de `previousResponseId` e renderização segura de Markdown.
- `server.py`: servidor web `aiohttp` que serve o `frontend/` e expõe `GET /api/health` e `POST /api/chat`.
- `agent-char-maker-inst.txt`: instruções de comportamento do agente **Escriba de Heróis**.
- `DM_chat_app.py`: versão original em linha de comando (CLI) síncrona com streaming.
- `chat-async.py`: exemplo assíncrono em linha de comando.
- `requirements.txt`: dependências principais do projeto.
- `.env`: variáveis de ambiente (não versionado/confidencial).

---

## Pré-requisitos

1. **Ambiente Python (`.venv`)**
   Se ainda não tiver o ambiente virtual ativado/instalado:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt azure-ai-projects
   ```

2. **Autenticação no Azure**
   O projeto utiliza `DefaultAzureCredential` (sem chave fixa de API). Antes de testar, garanta que sua sessão do Azure CLI esteja autenticada:
   ```powershell
   az login
   ```

3. **Arquivo `.env`**
   Configure na raiz do projeto uma das combinações abaixo:
   - Para projeto do **Azure AI Foundry** (usado pelo `server.py`):
     ```env
     PROJECT_ENDPOINT=https://<seu-recurso>.services.ai.azure.com/api/projects/<seu-projeto>
     MODEL_DEPLOYMENT_NAME=<nome-do-deployment>
     ```
   - Ou para endpoint **Azure OpenAI** direto (usado por `server.py`, `DM_chat_app.py` e `chat-async.py`):
     ```env
     AZURE_OPENAI_ENDPOINT=https://<seu-recurso>.openai.azure.com/openai/v1/
     MODEL_DEPLOYMENT=<nome-do-deployment>
     ```

---

## Como Executar e Testar a Aplicação Web

### 1. Iniciar o servidor

No terminal PowerShell, dentro da pasta `Project_DM`, execute:

```powershell
.\.venv\Scripts\python.exe server.py
```

Você deverá ver a saída:

```text
Project DM rodando em http://127.0.0.1:8000
```

*(Para alterar a porta, defina a variável `PORT`, por exemplo `$env:PORT=8080` antes de iniciar.)*

### 2. Testar no navegador

1. Abra `http://127.0.0.1:8000` no navegador.
2. Verifique o selo no topo direito: ele deve mudar para **`Conectado ao Escriba`** (verde).
3. Envie uma mensagem ou clique em uma das sugestões rápidas, como **`Criar herói (2014)`**.
4. Observe a resposta chegando em tempo real (streaming) e responda novamente para confirmar que o contexto é mantido entre turnos (via `previous_response_id`).
5. Clique em **`Nova Ficha`** para reiniciar a conversa e limpar o `previous_response_id`.

---

## Testes Rápidos pelo Terminal

### Teste 1: Verificar rotas estáticas e saúde da API (`GET /api/health`)

Com o servidor rodando em outro terminal, execute:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health
```

Saída esperada:

```text
status configured
------ ----------
ok           True
```

### Teste 2: Teste automatizado integrado (sem precisar abrir servidor manualmente)

Este comando sobe a aplicação em memória usando `aiohttp.test_utils.TestClient`, valida os arquivos estáticos, testa a validação de entrada vazia e faz uma chamada real ao `POST /api/chat`:

```powershell
.\.venv\Scripts\python.exe -c @"
import asyncio, json
from aiohttp.test_utils import TestClient, TestServer
import server

async def run_test():
    app = server.create_app()
    async with TestClient(TestServer(app)) as client:
        assert (await client.get('/')).status == 200
        assert (await client.get('/style.css')).status == 200
        assert (await client.get('/script.js')).status == 200

        health = await (await client.get('/api/health')).json()
        print('Health:', health)

        resp = await client.post('/api/chat', json={
            'message': 'Oi, quero criar um guerreiro nivel 1 (2014).',
            'previous_response_id': None,
        })
        raw = await resp.text()
        events = [
            json.loads(line[6:])
            for chunk in raw.strip().split('\n\n')
            for line in chunk.split('\n')
            if line.startswith('data: ')
        ]
        errors = [e for e in events if e.get('type') == 'error']
        done = [e for e in events if e.get('type') == 'done']
        text = ''.join(e.get('delta', '') for e in events if e.get('type') == 'delta')

        print('Status:', resp.status)
        print('Erros:', errors)
        print('Response ID:', done[0].get('response_id') if done else None)
        print('Resposta:', text[:200])

asyncio.run(run_test())
"@
```

### Teste 3: Executar a versão CLI (`DM_chat_app.py`)

Se quiser testar o chatbot diretamente no terminal (requer `AZURE_OPENAI_ENDPOINT` e `MODEL_DEPLOYMENT` no `.env`):

```powershell
.\.venv\Scripts\python.exe DM_chat_app.py
```

---

## Solução de Problemas Comuns

- **`Falta configurar .env` no selo da página**: verifique se o arquivo `.env` está na raiz do projeto com `PROJECT_ENDPOINT` e `MODEL_DEPLOYMENT_NAME` (ou `AZURE_OPENAI_ENDPOINT` e `MODEL_DEPLOYMENT`).
- **`Servidor offline` no selo da página**: confirme se `server.py` está em execução no terminal e se você acessou via `http://127.0.0.1:8000` (e não abrindo o `index.html` diretamente como `file://`).
- **Erro de autenticação Azure**: execute `az login` novamente no terminal e reinicie o `server.py` (`Ctrl+C` e execute de novo).
