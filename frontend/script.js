"use strict";

/**
 * Project DM — Script do Frontend (JavaScript puro)
 * ------------------------------------------------
 * Este arquivo controla:
 * 1. A verificação de conexão com o servidor Python (/api/health).
 * 2. O envio de mensagens para /api/chat usando fetch + streaming SSE.
 * 3. A manutenção do contexto da conversa via `previousResponseId`.
 * 4. A renderização segura de Markdown (títulos, listas e tabelas da ficha).
 */

document.addEventListener("DOMContentLoaded", () => {
  // Referências aos elementos da página
  const chatMessages = document.getElementById("chat-messages");
  const chatForm = document.getElementById("chat-form");
  const userInput = document.getElementById("user-input");
  const sendBtn = document.getElementById("send-btn");
  const resetBtn = document.getElementById("reset-btn");
  const statusBadge = document.getElementById("connection-status");
  const promptChips = document.querySelectorAll(".prompt-chip");

  // Estado da conversa (equivalente ao `last_response_id` do DM_chat_app.py)
  let previousResponseId = null;
  let isSending = false;

  // Verifica se o servidor backend está ativo ao carregar a página
  checkServerHealth();

  // Envio do formulário (botão Enviar ou tecla Enter)
  chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = userInput.value.trim();
    if (!text || isSending) {
      return;
    }

    userInput.value = "";
    autoResizeTextarea();
    await handleUserPrompt(text);
  });

  // Enter envia; Shift+Enter insere quebra de linha
  userInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      chatForm.requestSubmit();
    }
  });

  // Ajuste automático da altura da caixa de texto
  userInput.addEventListener("input", autoResizeTextarea);

  // Botões de sugestão rápida
  promptChips.forEach((chip) => {
    chip.addEventListener("click", async () => {
      if (isSending) {
        return;
      }
      const prompt = chip.getAttribute("data-prompt");
      if (prompt) {
        await handleUserPrompt(prompt);
      }
    });
  });

  // Botão "Nova Ficha" limpa o chat e zera o previousResponseId
  resetBtn.addEventListener("click", () => {
    if (isSending) {
      return;
    }
    previousResponseId = null;
    chatMessages.replaceChildren();
    addStaticGreeting();
    userInput.focus();
  });

  /**
   * Ajusta a altura do textarea conforme o conteúdo digitado.
   */
  function autoResizeTextarea() {
    userInput.style.height = "auto";
    userInput.style.height = `${Math.min(userInput.scrollHeight, 150)}px`;
  }

  /**
   * Consulta o endpoint /api/health para informar se o backend está online.
   */
  async function checkServerHealth() {
    try {
      const response = await fetch("/api/health");
      if (!response.ok) {
        throw new Error("Resposta inválida do servidor");
      }
      const data = await response.json();
      if (data.configured) {
        setStatus("Conectado ao Escriba", "status-online");
      } else {
        setStatus("Falta configurar .env", "status-offline");
      }
    } catch (_err) {
      setStatus("Servidor offline (execute server.py)", "status-offline");
    }
  }

  function setStatus(label, cssClass) {
    statusBadge.textContent = label;
    statusBadge.className = `status-badge ${cssClass}`;
  }

  /**
   * Recria a saudação inicial quando o usuário clica em "Nova Ficha".
   */
  function addStaticGreeting() {
    const body = createMessageElement("assistant", "Escriba de Heróis");
    renderMarkdownSafely(
      body,
      "Saudações, aventureiro! Uma nova página em branco está pronta.\n\nDiga-me qual herói você deseja criar hoje (**regras de 2014** ou **2024**)."
    );
    scrollToBottom();
  }

  /**
   * Fluxo principal de envio de uma mensagem e recebimento via streaming SSE.
   */
  async function handleUserPrompt(text) {
    setLoadingState(true);

    // 1. Mostra a mensagem do usuário
    const userBody = createMessageElement("user", "Aventureiro");
    userBody.textContent = text;
    scrollToBottom();

    // 2. Cria o balão do assistente com cursor de digitação
    const assistantBody = createMessageElement("assistant", "Escriba de Heróis");
    const cursor = document.createElement("span");
    cursor.className = "typing-cursor";
    assistantBody.appendChild(cursor);
    scrollToBottom();

    let accumulatedText = "";

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: text,
          previous_response_id: previousResponseId,
        }),
      });

      if (!response.ok || !response.body) {
        const errorText = await response.text();
        throw new Error(errorText || `Erro HTTP ${response.status}`);
      }

      // Lê o stream linha a linha no formato Server-Sent Events (data: {...})
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const rawEvent of events) {
          const dataLine = rawEvent
            .split("\n")
            .find((line) => line.startsWith("data: "));
          if (!dataLine) {
            continue;
          }

          const payload = JSON.parse(dataLine.slice(6));

          if (payload.type === "delta" && payload.delta) {
            accumulatedText += payload.delta;
            renderMarkdownSafely(assistantBody, accumulatedText);
            assistantBody.appendChild(cursor);
            scrollToBottom();
          } else if (payload.type === "done") {
            previousResponseId = payload.response_id || previousResponseId;
          } else if (payload.type === "error") {
            throw new Error(payload.error || "Erro desconhecido ao consultar o Escriba.");
          }
        }
      }

      cursor.remove();
      if (!accumulatedText.trim()) {
        assistantBody.textContent = "O Escriba permaneceu em silêncio. Tente novamente.";
      } else {
        renderMarkdownSafely(assistantBody, accumulatedText);
      }
      setStatus("Conectado ao Escriba", "status-online");
    } catch (error) {
      cursor.remove();
      assistantBody.parentElement.classList.add("message-error");
      assistantBody.textContent = `Não foi possível falar com o Escriba: ${error.message}`;
    } finally {
      setLoadingState(false);
      scrollToBottom();
      userInput.focus();
    }
  }

  function setLoadingState(loading) {
    isSending = loading;
    sendBtn.disabled = loading;
    sendBtn.textContent = loading ? "Invocando..." : "Enviar";
  }

  /**
   * Cria e insere um balão de mensagem no histórico, retornando o contêiner do texto.
   */
  function createMessageElement(role, authorName) {
    const article = document.createElement("article");
    article.className = `message message-${role}`;

    const author = document.createElement("div");
    author.className = "message-author";
    author.textContent = authorName;

    const body = document.createElement("div");
    body.className = "message-body";

    article.appendChild(author);
    article.appendChild(body);
    chatMessages.appendChild(article);

    return body;
  }

  function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  // =========================================================================
  // Renderizador didático e seguro de Markdown (sem usar innerHTML)
  // Suporta: títulos (##, ###), blocos de código, tabelas, listas e negrito/itálico.
  // =========================================================================

  function renderMarkdownSafely(container, markdown) {
    container.replaceChildren();
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Linha vazia
      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Bloco de código cercado por ```
      if (line.trim().startsWith("```")) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1; // pula ``` final
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeLines.join("\n");
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }

      // Tabela Markdown (linhas iniciando com |)
      if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const headerRow = buildTableRow(line, "th");
        thead.appendChild(headerRow);
        table.appendChild(thead);

        i += 2; // pula cabeçalho e linha separadora |---|---|
        const tbody = document.createElement("tbody");
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          tbody.appendChild(buildTableRow(lines[i], "td"));
          i += 1;
        }
        table.appendChild(tbody);
        container.appendChild(table);
        continue;
      }

      // Títulos (#, ##, ###)
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(headingMatch[1].length + 1, 3); // h2 ou h3 dentro do card
        const heading = document.createElement(`h${level}`);
        appendInlineFormatting(heading, headingMatch[2]);
        container.appendChild(heading);
        i += 1;
        continue;
      }

      // Lista com marcadores (- ou *)
      if (/^\s*[-*]\s+/.test(line)) {
        const ul = document.createElement("ul");
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendInlineFormatting(li, lines[i].replace(/^\s*[-*]\s+/, ""));
          ul.appendChild(li);
          i += 1;
        }
        container.appendChild(ul);
        continue;
      }

      // Lista numerada (1. , 2. )
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement("ol");
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendInlineFormatting(li, lines[i].replace(/^\s*\d+\.\s+/, ""));
          ol.appendChild(li);
          i += 1;
        }
        container.appendChild(ol);
        continue;
      }

      // Parágrafo comum (agrupa linhas consecutivas de texto)
      const paragraphLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith("```") &&
        !lines[i].trim().startsWith("|") &&
        !/^(#{1,3})\s+/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paragraphLines.push(lines[i]);
        i += 1;
      }

      const p = document.createElement("p");
      appendInlineFormatting(p, paragraphLines.join(" "));
      container.appendChild(p);
    }
  }

  function isTableSeparator(line) {
    return /^\s*\|?(\s*:?-+:?\s*\|)+\s*$/.test(line.trim());
  }

  function buildTableRow(line, cellTag) {
    const tr = document.createElement("tr");
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|");

    for (const cellText of cells) {
      const cell = document.createElement(cellTag);
      appendInlineFormatting(cell, cellText.trim());
      tr.appendChild(cell);
    }
    return tr;
  }

  /**
   * Converte **negrito**, *itálico* e `código` em nós DOM seguros.
   */
  function appendInlineFormatting(parent, text) {
    const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }

      const token = match[0];
      if (token.startsWith("**") && token.endsWith("**")) {
        const strong = document.createElement("strong");
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.startsWith("*") && token.endsWith("*")) {
        const em = document.createElement("em");
        em.textContent = token.slice(1, -1);
        parent.appendChild(em);
      } else if (token.startsWith("`") && token.endsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      }

      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }
});
