"use strict";

// Escrita no GitHub com aprovacao do Michel.
// Fluxo: pedido (voz/texto) -> PROPOSTA (repo, caminho, conteudo, commit)
// mostrada na tela -> Michel toca Aprovar e digita o APP_PIN -> so entao
// o servidor escreve, uma unica vez. Sem GITHUB_TOKEN ou sem APP_PIN na
// Vercel, nada e escrito. Token e PIN nunca vao para o navegador nem chat.

const crypto = require("crypto");

const DEFAULT_ALLOWLIST = [
  "detiillimichel-max/Pictures-Filmes",
  "detiillimichel-max/Jarvis-PWA",
  "detiillimichel-max/Sherlock-busca-"
];
const MAX_CONTENT_BYTES = 32 * 1024;
const PROPOSAL_TTL_MS = 10 * 60 * 1000;
// Conversa continua no modelo leve (api/gemini.js). So a proposta de codigo
// usa modelo maior primeiro; se a cota gratuita dele acabar ou estiver
// sobrecarregado, cai para Flash, depois para os leves e Groq/OpenRouter.
const CODING_MODEL = "gemini-2.5-pro";
const LIGHT_MODEL = "gemini-3.5-flash-lite";
const GEMINI_MODELS = [CODING_MODEL, "gemini-2.5-flash", LIGHT_MODEL, "gemini-2.5-flash-lite"];
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".json", ".js", ".mjs", ".css", ".html", ".htm",
  ".yml", ".yaml", ".svg", ".gitignore"
]);
const SECRET_PATTERNS = [
  /ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/,
  /AIza[A-Za-z0-9_-]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(APP_PIN|GITHUB_TOKEN|GEMINI_API_KEY)\s*[:=]\s*\S+/i
];

const buckets = new Map();
const consumedNonces = new Map();

function allowlist() {
  const raw = String(process.env.GITHUB_WRITE_REPOS || "").trim();
  const list = raw ? raw.split(",").map(s => s.trim()).filter(Boolean) : DEFAULT_ALLOWLIST;
  return list.filter(r => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r));
}

// Workflow (.github/workflows/*.yml) so e permitido quando GITHUB_WRITE_REPOS
// tem UM unico repositorio: o sandbox do Michel (detiillimichel-max/Teste).
// Com a lista padrao ou varios repositorios, workflow continua bloqueado.
function workflowSandboxRepo() {
  const list = allowlist();
  return list.length === 1 ? list[0] : null;
}

function isWorkflowPath(path) {
  return /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/i.test(String(path || ""));
}

const WORKFLOW_WARNING = "⚠️ Atenção: isto é um workflow do GitHub Actions. " +
  "Ao aprovar, este arquivo pode rodar código automaticamente no repositório sandbox. " +
  "Confira cada passo antes de digitar o PIN.";

function setupState() {
  return {
    hasToken: Boolean(process.env.GITHUB_TOKEN),
    hasPin: Boolean(process.env.APP_PIN),
    allowlist: allowlist(),
    workflowSandboxRepo: workflowSandboxRepo()
  };
}

function validateProposal(input) {
  const repo = String(input?.repo || "").trim();
  const path = String(input?.path || "").trim();
  const content = typeof input?.content === "string" ? input.content : "";
  const commitMessage = String(input?.commitMessage || "").trim().replace(/\s+/g, " ").slice(0, 120);
  const summary = String(input?.summary || "").trim().slice(0, 300);

  if (!allowlist().includes(repo)) {
    return { error: "Repositório fora da lista permitida para escrita: " + (repo || "(vazio)") + ". Permitidos: " + allowlist().join(", ") + "." };
  }
  if (!path || path.length > 200) return { error: "Caminho do arquivo inválido." };
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return { error: "Caminho do arquivo inválido." };
  const segments = path.split("/");
  if (segments.some(s => !s || s === "." || s === "..")) return { error: "Caminho do arquivo inválido (sem .. nem pastas vazias)." };
  const lower = path.toLowerCase();
  const workflow = isWorkflowPath(path);
  if (lower.startsWith(".github/") || lower.includes("/.github/")) {
    if (!workflow || repo !== workflowSandboxRepo()) {
      return { error: "Por segurança, workflow do GitHub Actions só é permitido como .github/workflows/nome.yml no repositório sandbox único de GITHUB_WRITE_REPOS. Nos outros repositórios, continua bloqueado." };
    }
  }
  if (segments.some(s => s.startsWith(".") && s !== ".gitignore" && !(workflow && s === ".github"))) {
    return { error: "Por segurança, arquivos e pastas ocultos não são permitidos." };
  }
  const base = segments[segments.length - 1].toLowerCase();
  if (/^\.env/.test(base) || /(secret|credential|passwd|password|\.pem$|\.key$|id_rsa|id_ed25519)/.test(base)) {
    return { error: "Por segurança, arquivos de segredo não são permitidos." };
  }
  const dot = base.lastIndexOf(".");
  const ext = base === ".gitignore" ? ".gitignore" : (dot >= 0 ? base.slice(dot) : "");
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { error: "Tipo de arquivo não permitido para escrita pelo Jarvis: " + (ext || "(sem extensão)") + ". Use .md, .txt, .json, .js, .css, .html, .yml ou .svg." };
  }
  if (!content.trim()) return { error: "O conteúdo do arquivo ficou vazio." };
  if (Buffer.byteLength(content, "utf8") > MAX_CONTENT_BYTES) {
    return { error: "Arquivo grande demais para escrita pelo Jarvis (limite de 32 KB)." };
  }
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(content)) return { error: "O conteúdo parece conter uma chave ou segredo. Por segurança, a proposta foi recusada." };
  }
  if (!commitMessage) return { error: "Faltou a mensagem do commit." };
  return { value: { repo, path, content, commitMessage, summary, isWorkflow: workflow } };
}

function signingSecret() {
  const pin = process.env.APP_PIN || "";
  const token = process.env.GITHUB_TOKEN || "";
  if (!pin || !token) return null;
  return crypto.createHash("sha256").update("jarvis-github-write:" + pin + ":" + token).digest();
}

function signProposal(payload) {
  const secret = signingSecret();
  if (!secret) return null;
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}

function verifyProposal(token) {
  const secret = signingSecret();
  if (!secret || typeof token !== "string") return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra) return null;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(body, "base64url").toString("utf8")); }
  catch (_) { return null; }
}

function pinMatches(given) {
  const expected = process.env.APP_PIN || "";
  if (!expected || typeof given !== "string" || !given) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const item = buckets.get(key) || { start: now, count: 0 };
  if (now - item.start >= windowMs) { item.start = now; item.count = 0; }
  item.count += 1;
  buckets.set(key, item);
  if (buckets.size > 2000) buckets.clear();
  return item.count > max;
}

async function ghApi(method, path, body) {
  const headers = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Jarvis-PWA"
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  if (body) headers["Content-Type"] = "application/json";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch("https://api.github.com" + path, {
      method, headers, signal: controller.signal,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } finally { clearTimeout(timer); }
}

function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

// Le o estado atual do arquivo alvo (sem escrever nada).
async function currentFileState(repo, path) {
  const info = await ghApi("GET", "/repos/" + repo);
  if (!info.ok) return { error: "Não foi possível consultar o repositório " + repo + " (HTTP " + info.status + ")." };
  const branch = info.data.default_branch || "main";
  const file = await ghApi("GET", "/repos/" + repo + "/contents/" + encodePath(path) + "?ref=" + encodeURIComponent(branch));
  if (file.status === 404) return { branch, exists: false, sha: null, content: null };
  if (!file.ok) return { error: "Não foi possível ler o arquivo atual (HTTP " + file.status + ")." };
  if (Array.isArray(file.data) || file.data.type !== "file") return { error: "O caminho apontado é uma pasta, não um arquivo." };
  let content = null;
  if (file.data.encoding === "base64" && typeof file.data.content === "string") {
    content = Buffer.from(file.data.content.replace(/\n/g, ""), "base64").toString("utf8");
  }
  return { branch, exists: true, sha: file.data.sha || null, content };
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Aceita JSON puro, com cerca de codigo ou com texto em volta (provedores de reserva).
function parseAiJson(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(raw); } catch (_) {}
  const start = raw.indexOf("{"), end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
  throw new Error("resposta sem JSON");
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

// Uma tentativa num provedor. Devolve { value } ou { status } em erro HTTP,
// ou lanca em erro de rede/timeout/JSON invalido.
async function tryGeminiModel(apiKey, model, prompt) {
  const response = await fetchWithTimeout(
    "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 4096, responseMimeType: "application/json" }
      })
    }, 20000);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { status: response.status, retryAfter: response.headers.get("retry-after") };
  const text = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
  return { value: parseAiJson(text) };
}

async function tryChatProvider(provider, prompt) {
  const body = {
    model: provider.model,
    messages: [
      { role: "system", content: "Responda somente JSON valido, sem texto em volta." },
      { role: "user", content: prompt }
    ],
    max_tokens: 4096
  };
  if (provider.jsonMode) body.response_format = { type: "json_object" };
  const response = await fetchWithTimeout(provider.url, {
    method: "POST",
    headers: { "Authorization": "Bearer " + provider.key, "Content-Type": "application/json",
      "HTTP-Referer": "https://jarvis-pwa-theta-livid.vercel.app/", "X-Title": "Jarvis PWA" },
    body: JSON.stringify(body)
  }, 20000);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { status: response.status, retryAfter: response.headers.get("retry-after") };
  return { value: parseAiJson(data?.choices?.[0]?.message?.content || "") };
}

function chatProviders() {
  const providers = [];
  if (process.env.GROQ_API_KEY) providers.push({ name: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, model: "llama-3.3-70b-versatile", jsonMode: true });
  if (process.env.OPENROUTER_API_KEY) providers.push({ name: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", key: process.env.OPENROUTER_API_KEY, model: "openrouter/auto", jsonMode: false });
  return providers;
}

// Prepara a proposta com a IA: tenta de novo em erro temporario (429/503 etc.)
// com espera crescente, troca de modelo Gemini e, se houver chave, usa
// Groq/OpenRouter de reserva. So desiste depois de esgotar as opcoes.
async function askGeminiJson(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  const providers = chatProviders();
  if (!apiKey && !providers.length) {
    throw new Error("Nenhuma chave de IA configurada na Vercel (GEMINI_API_KEY, GROQ_API_KEY ou OPENROUTER_API_KEY). Nada foi escrito.");
  }
  let lastStatus = null;
  const attempts = [];
  if (apiKey) {
    // Modelo principal: 3 tentativas. Reservas Gemini: 1 tentativa cada.
    attempts.push(() => tryGeminiModel(apiKey, GEMINI_MODELS[0], prompt));
    attempts.push(() => tryGeminiModel(apiKey, GEMINI_MODELS[0], prompt));
    attempts.push(() => tryGeminiModel(apiKey, GEMINI_MODELS[0], prompt));
    for (const model of GEMINI_MODELS.slice(1)) attempts.push(() => tryGeminiModel(apiKey, model, prompt));
  }
  for (const provider of providers) {
    attempts.push(() => tryChatProvider(provider, prompt));
    attempts.push(() => tryChatProvider(provider, prompt));
  }
  const startedAt = Date.now();
  for (let i = 0; i < attempts.length; i++) {
    if (i > 0 && Date.now() - startedAt > 50000) break; // nao estoura o tempo da funcao
    try {
      const result = await attempts[i]();
      if (result.value) return result.value;
      lastStatus = result.status || lastStatus;
      // Erro permanente (chave invalida, pedido recusado): nao adianta repetir
      // no mesmo provedor, mas ainda vale tentar o proximo da lista.
      if (!TRANSIENT_STATUS.has(result.status) && result.status !== 404) {
        // pula as repeticoes restantes do mesmo bloco Gemini principal
        if (apiKey && i < 2) i = 2;
      }
      if (i < attempts.length - 1) {
        const retryAfterSec = Number(result.retryAfter);
        const wait = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 5000)
          : Math.min(800 * Math.pow(2, i), 4000) + Math.floor(Math.random() * 400);
        await sleep(wait);
      }
    } catch (error) {
      // Rede, timeout ou JSON invalido: trata como temporario e tenta o proximo.
      if (i < attempts.length - 1) await sleep(Math.min(800 * Math.pow(2, i), 4000));
    }
  }
  throw new Error(
    "A IA está sobrecarregada agora" + (lastStatus ? " (erro temporário HTTP " + lastStatus + ")" : "") +
    ". Tentei de novo algumas vezes e também os serviços de reserva, sem sucesso. " +
    "Aguarde um minuto e peça de novo, senhor. Nada foi escrito."
  );
}

// Transforma o pedido falado/escrito numa proposta estruturada (sem escrever).
async function proposalFromRequest(requestText) {
  const draft = await askGeminiJson(
    "Você prepara uma proposta de escrita de UM arquivo no GitHub para o Michel aprovar depois. " +
    "Nada será escrito sem a aprovação dele. Repositórios permitidos: " + allowlist().join(", ") + ". " +
    "Apelidos: Pictures-Filmes é o Cinema do Drive; Sherlock-busca- é o Sherlock; Jarvis-PWA é o Jarvis; Teste é o sandbox. " +
    (workflowSandboxRepo()
      ? "Se o pedido for criar ou editar um workflow do GitHub Actions, use repo " + workflowSandboxRepo() +
        " e path .github/workflows/nome.yml (só nesse repositório sandbox isso é permitido). "
      : "Nunca proponha arquivo em .github/workflows. ") +
    "Responda SOMENTE JSON com as chaves: repo (um dos permitidos, formato dono/nome), path (caminho do arquivo, " +
    "sem barra no início, nunca arquivo de segredo), content (conteúdo completo do arquivo, " +
    "texto puro, até 8000 caracteres), commitMessage (curta, em português), summary (uma frase em português explicando a mudança). " +
    "Se o pedido não disser o repositório, escolha o mais provável pelo assunto; se não disser o caminho, sugira um caminho simples e claro. " +
    "Nunca inclua chaves, senhas ou tokens no conteúdo.\n\nPedido do Michel: " + requestText
  );
  let checked = validateProposal(draft);
  if (checked.error) return checked;
  let proposal = checked.value;

  // Se o arquivo ja existe, a IA revisa vendo o conteudo atual, para editar sem apagar o resto.
  const state = await currentFileState(proposal.repo, proposal.path);
  if (state.error) return { error: state.error };
  if (state.exists && typeof state.content === "string" && state.content.length <= 20000) {
    const revised = await askGeminiJson(
      "O arquivo " + proposal.path + " já existe no repositório " + proposal.repo + ". " +
      "Reescreva o conteúdo COMPLETO dele aplicando só o pedido do Michel, preservando o restante. " +
      "Responda SOMENTE JSON com as chaves: content (conteúdo completo novo, até 16000 caracteres), " +
      "commitMessage (curta, em português), summary (uma frase em português).\n\n" +
      "Conteúdo atual:\n---\n" + state.content + "\n---\n\nPedido do Michel: " + requestText
    );
    checked = validateProposal({ ...proposal, content: revised.content, commitMessage: revised.commitMessage || proposal.commitMessage, summary: revised.summary || proposal.summary });
    if (checked.error) return checked;
    proposal = checked.value;
  }
  return { value: proposal, state };
}

async function handlePropose(body) {
  let proposal, state;
  if (body && typeof body.request === "string" && body.request.trim()) {
    const result = await proposalFromRequest(body.request.trim().slice(0, 2000));
    if (result.error) return { status: 400, json: { ok: false, error: result.error } };
    proposal = result.value; state = result.state;
  } else if (body && body.proposal && typeof body.proposal === "object") {
    const checked = validateProposal(body.proposal);
    if (checked.error) return { status: 400, json: { ok: false, error: checked.error } };
    proposal = checked.value;
    state = await currentFileState(proposal.repo, proposal.path);
    if (state.error) return { status: 502, json: { ok: false, error: state.error } };
  } else {
    return { status: 400, json: { ok: false, error: "Pedido vazio. Diga qual arquivo criar ou editar e em qual repositório." } };
  }

  const setup = setupState();
  const expiresAt = Date.now() + PROPOSAL_TTL_MS;
  const payload = {
    ...proposal,
    branch: state.branch,
    exists: state.exists,
    expectedSha: state.sha,
    nonce: crypto.randomBytes(12).toString("base64url"),
    expiresAt
  };
  const proposalToken = signProposal(payload);
  return {
    status: 200,
    json: {
      ok: true,
      proposal: {
        repo: proposal.repo, path: proposal.path, branch: state.branch,
        action: state.exists ? "editar arquivo existente" : "criar arquivo novo",
        content: proposal.content, commitMessage: proposal.commitMessage,
        summary: proposal.summary, expiresAt,
        isWorkflow: Boolean(proposal.isWorkflow),
        warning: proposal.isWorkflow ? WORKFLOW_WARNING : null
      },
      proposalToken,
      setupNeeded: !setup.hasToken || !setup.hasPin,
      setup: { hasToken: setup.hasToken, hasPin: setup.hasPin },
      message: proposalToken
        ? "Proposta pronta. Nada foi escrito ainda: confira na tela, digite o PIN e toque em Aprovar."
        : "Proposta pronta, mas a escrita ainda não está configurada na Vercel (faltam GITHUB_TOKEN e/ou APP_PIN). Nada foi escrito."
    }
  };
}

async function handleApprove(body) {
  const setup = setupState();
  if (!setup.hasToken || !setup.hasPin) {
    return { status: 503, json: { ok: false, error: "Escrita não configurada na Vercel: cadastre GITHUB_TOKEN e APP_PIN nas variáveis de ambiente e faça Redeploy. Nada foi escrito." } };
  }
  if (!pinMatches(body?.pin)) {
    return { status: 401, json: { ok: false, error: "PIN incorreto. Nada foi escrito." } };
  }
  const payload = verifyProposal(body?.proposalToken);
  if (!payload) return { status: 400, json: { ok: false, error: "Proposta inválida ou adulterada. Peça de novo. Nada foi escrito." } };
  if (Date.now() > payload.expiresAt) return { status: 410, json: { ok: false, error: "A proposta expirou (vale 10 minutos). Peça de novo. Nada foi escrito." } };
  if (consumedNonces.has(payload.nonce)) return { status: 409, json: { ok: false, error: "Esta proposta já foi usada. Nada foi escrito de novo." } };

  const checked = validateProposal(payload);
  if (checked.error) return { status: 400, json: { ok: false, error: checked.error } };
  const proposal = checked.value;

  // Confere se o arquivo nao mudou desde a proposta (tambem impede uso repetido).
  const state = await currentFileState(proposal.repo, proposal.path);
  if (state.error) return { status: 502, json: { ok: false, error: state.error } };
  if (state.exists !== payload.exists || (state.sha || null) !== (payload.expectedSha || null)) {
    return { status: 409, json: { ok: false, error: "O arquivo mudou desde a proposta. Peça uma proposta nova para conferir. Nada foi escrito." } };
  }

  consumedNonces.set(payload.nonce, Date.now());
  for (const [nonce, at] of consumedNonces) if (Date.now() - at > PROPOSAL_TTL_MS) consumedNonces.delete(nonce);

  const putBody = {
    message: proposal.commitMessage,
    content: Buffer.from(proposal.content, "utf8").toString("base64"),
    branch: payload.branch || state.branch
  };
  if (state.exists && state.sha) putBody.sha = state.sha;
  const result = await ghApi("PUT", "/repos/" + proposal.repo + "/contents/" + encodePath(proposal.path), putBody);
  if (!result.ok) {
    consumedNonces.delete(payload.nonce);
    const hint = result.status === 401 || result.status === 403
      ? " Confira se o GITHUB_TOKEN na Vercel tem Contents: Read and write neste repositório" +
        (proposal.isWorkflow ? " e também Actions e Workflows: Read and write, para arquivo .yml." : ".")
      : "";
    return { status: 502, json: { ok: false, error: "O GitHub recusou a escrita (HTTP " + result.status + ")." + hint + " Nada foi escrito." } };
  }
  return {
    status: 200,
    json: {
      ok: true,
      repo: proposal.repo, path: proposal.path,
      action: state.exists ? "editado" : "criado",
      commitSha: result.data?.commit?.sha || null,
      commitUrl: result.data?.commit?.html_url || null,
      message: "Pronto, Michel: arquivo " + (state.exists ? "editado" : "criado") + " em " + proposal.repo + "/" + proposal.path + "."
    }
  };
}

const ALLOWED_ORIGINS = ["https://detiillimichel-max.github.io"];
function applyCors(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  return false;
}

async function handler(req, res) {
  if (applyCors(req, res)) return;
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Método não permitido." });
  }
  const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const action = req.body?.action;
  try {
    if (action === "status") {
      if (rateLimited("status:" + ip, 20, 60 * 1000)) return res.status(429).json({ ok: false, error: "Muitas consultas. Aguarde um minuto." });
      const setup = setupState();
      return res.status(200).json({
        ok: true, configured: setup.hasToken && setup.hasPin,
        proposalAi: { retryTransient: true, codingModel: CODING_MODEL,
          conversationModel: LIGHT_MODEL, geminiModels: GEMINI_MODELS,
          fallbackProviders: chatProviders().map(p => p.name) },
        hasToken: setup.hasToken, hasPin: setup.hasPin, allowlist: setup.allowlist,
        workflowSandboxRepo: setup.workflowSandboxRepo,
        message: setup.hasToken && setup.hasPin
          ? "Escrita no GitHub configurada, sempre com proposta, aprovação e PIN. Repositórios permitidos: " + setup.allowlist.join(", ") + "." +
            (setup.workflowSandboxRepo ? " Workflow .yml só nesse repositório sandbox, com aviso no cartão." : "")
          : "Escrita no GitHub aguardando configuração na Vercel: " +
            [!setup.hasToken && "GITHUB_TOKEN", !setup.hasPin && "APP_PIN"].filter(Boolean).join(" e ") +
            ". Sem isso, o Jarvis só mostra a proposta e não escreve nada."
      });
    }
    if (action === "propose") {
      if (rateLimited("propose:" + ip, 6, 10 * 60 * 1000)) return res.status(429).json({ ok: false, error: "Muitas propostas seguidas. Aguarde alguns minutos." });
      const result = await handlePropose(req.body || {});
      return res.status(result.status).json(result.json);
    }
    if (action === "approve") {
      if (rateLimited("approve:" + ip, 8, 10 * 60 * 1000)) return res.status(429).json({ ok: false, error: "Muitas tentativas de aprovação. Aguarde alguns minutos." });
      const result = await handleApprove(req.body || {});
      return res.status(result.status).json(result.json);
    }
    return res.status(400).json({ ok: false, error: "Ação inválida. Use status, propose ou approve." });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message || "Não foi possível concluir." });
  }
}

module.exports = handler;
module.exports._test = { validateProposal, signProposal, verifyProposal, pinMatches, allowlist, setupState, handlePropose, handleApprove, workflowSandboxRepo, isWorkflowPath };
