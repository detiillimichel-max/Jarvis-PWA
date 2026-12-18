// Geração de vídeo do Jarvis via Hugging Face Inference Providers (roteamento fal-ai).
// O token fica só na Vercel: HF_TOKEN (fine-grained, permissão "Make calls to Inference Providers").
// NUNCA coloque o token no código, no navegador ou no chat.
// Conta gratuita NÃO tem créditos mensais garantidos: cada vídeo consome créditos
// comprados/PRO do provedor. Por isso gerar exige o PIN do Jarvis (APP_PIN) e confirmação na tela.
const crypto = require("crypto");

// Modelos de pesos abertos pedidos pelo Michel, com o id do provedor fal-ai no router da HF.
const MODELS = {
  wan:    { label: "Wan 2.2 (5B)",        hf: "Wan-AI/Wan2.2-TI2V-5B",                 providerId: "fal-ai/wan/v2.2-5b/text-to-video" },
  ltx:    { label: "LTX-Video",           hf: "Lightricks/LTX-Video",                  providerId: "fal-ai/ltx-video" },
  hunyuan:{ label: "HunyuanVideo",        hf: "tencent/HunyuanVideo",                  providerId: "fal-ai/hunyuan-video" },
  cog:    { label: "CogVideoX",           hf: "THUDM/CogVideoX-5b",                    providerId: "fal-ai/cogvideox-5b" },
};
const ROUTER = "https://router.huggingface.co/fal-ai/";
const hits = new Map();
const pinFails = new Map();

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
function rateLimit(ip, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < windowMs);
  if (list.length >= max) return false;
  list.push(now); hits.set(ip, list); return true;
}
function pinOk(ip, pin) {
  const expected = process.env.APP_PIN || "";
  if (!expected) return { ok: false, setup: true };
  const rec = pinFails.get(ip) || { count: 0, until: 0 };
  if (rec.until > Date.now()) return { ok: false, locked: true };
  const a = Buffer.from(String(pin || "")), b = Buffer.from(expected);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    rec.count += 1;
    if (rec.count >= 5) { rec.until = Date.now() + 10 * 60000; rec.count = 0; }
    pinFails.set(ip, rec);
    return { ok: false };
  }
  pinFails.delete(ip);
  return { ok: true };
}
async function hfFetch(path, options = {}) {
  const token = process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || "";
  if (!token) { const e = new Error("HF_TOKEN não configurado na Vercel."); e.setup = true; throw e; }
  const r = await fetch(ROUTER + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch (_) {}
  if (!r.ok) {
    const detail = (data && (data.detail || data.error || data.message)) || text.slice(0, 300) || ("HTTP " + r.status);
    const e = new Error(typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300));
    e.status = r.status;
    if (r.status === 401 || r.status === 403) e.hint = "Token sem permissão de Inference Providers ou sem créditos.";
    if (r.status === 402) e.hint = "Sem créditos no Hugging Face: conta gratuita não mantém créditos mensais; é preciso comprar créditos ou assinar PRO.";
    throw e;
  }
  return data;
}
function findVideoUrl(data) {
  if (!data || typeof data !== "object") return null;
  if (data.video && typeof data.video.url === "string") return data.video.url;
  if (typeof data.video_url === "string") return data.video_url;
  if (Array.isArray(data.videos) && data.videos[0] && data.videos[0].url) return data.videos[0].url;
  for (const v of Object.values(data)) { const u = findVideoUrl(v); if (u) return u; }
  return null;
}


// ---- Caminho GRÁTIS dentro do Jarvis (Spaces públicos, fila ZeroGPU) ----
// Wan2.2-Fast é imagem->vídeo: sem foto do Michel, primeiro geramos a imagem
// inicial no Space oficial FLUX.1-schnell e depois animamos no Wan. Tudo por
// fila assíncrona do Gradio, com o HF_TOKEN do backend (cota ZeroGPU da conta).
const SPACES = {
  image: { base: "https://black-forest-labs-flux-1-schnell.hf.space", api: "infer" },
  video: { base: "https://prithivmlmods-wan2-2-fast.hf.space", api: "generate_video" },
};
const fnIndexCache = {};
function spaceHeaders(extra) {
  const token = process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || "";
  return { ...(token ? { Authorization: "Bearer " + token } : {}), ...(extra || {}) };
}
async function fnIndex(space) {
  if (fnIndexCache[space.api]) return fnIndexCache[space.api];
  const r = await fetch(space.base + "/config", { headers: spaceHeaders() });
  if (!r.ok) throw new Error("Space indisponível agora (HTTP " + r.status + ").");
  const cfg = await r.json();
  const dep = (cfg.dependencies || []).find(d => d.api_name === space.api);
  if (!dep) throw new Error("Space mudou a API; tente o botão de abrir o Space.");
  fnIndexCache[space.api] = dep.id;
  return dep.id;
}
async function queueJoin(space, data) {
  const idx = await fnIndex(space);
  const session = crypto.randomBytes(8).toString("hex");
  const r = await fetch(space.base + "/gradio_api/queue/join", {
    method: "POST", headers: spaceHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ data, fn_index: idx, session_hash: session }),
  });
  const text = await r.text();
  let out = null; try { out = JSON.parse(text); } catch (_) {}
  if (!r.ok || !out || !out.event_id)
    throw new Error("A fila gratuita recusou agora" + (r.status === 429 ? " (fila cheia/cota ZeroGPU do dia)" : "") + ". Tente de novo em alguns minutos ou use o botão de abrir o Space.");
  return { eventId: out.event_id, session };
}
// Segura a conexão SSE da fila por até ~40s (limite da função) e devolve o
// estado; o cliente chama de novo se ainda estiver na fila/gerando.
async function queuePoll(space, session) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40000);
  let rank = null, started = false;
  try {
    const r = await fetch(space.base + "/gradio_api/queue/data?session_hash=" + encodeURIComponent(session),
      { headers: spaceHeaders({ Accept: "text/event-stream" }), signal: ctrl.signal });
    if (!r.ok || !r.body) throw new Error("Não consegui consultar a fila gratuita (HTTP " + r.status + ").");
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        let msg = null; try { msg = JSON.parse(line.slice(5).trim()); } catch (_) {}
        if (!msg) continue;
        if (msg.msg === "estimation" && msg.rank != null) rank = msg.rank;
        if (msg.msg === "process_starts") started = true;
        if (msg.msg === "queue_full") return { state: "failed", error: "Fila gratuita cheia agora. Tente em alguns minutos." };
        if (msg.msg === "process_completed") {
          if (msg.success === false)
            return { state: "failed", error: "O Space gratuito falhou (cota ZeroGPU ou erro do modelo). Tente de novo ou abra o Space pelo botão verde." };
          return { state: "completed", data: (msg.output && msg.output.data) || [] };
        }
      }
    }
    return { state: started ? "processing" : "queued", rank };
  } catch (e) {
    if (e.name === "AbortError") return { state: started ? "processing" : "queued", rank };
    throw e;
  } finally { clearTimeout(timer); }
}
async function startWan(imageB64, prompt) {
  const job = await queueJoin(SPACES.video,
    [imageB64, prompt, 4, "", 3.5, 1.0, 1.0, 0, true]);
  return { stage: "video", session: job.session };
}

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método não permitido." });
  const ip = String(req.headers["x-forwarded-for"] || "local").split(",")[0].trim();
  const body = req.body || {};
  const action = body.action || "start";
  try {
    if (action === "models") {
      return res.json({ ok: true, configured: !!(process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN),
        models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label, hf: m.hf })) });
    }
    if (action === "start") {
      // Gerar gasta créditos: PIN obrigatório, limite baixo por IP.
      if (!rateLimit(ip + ":start", 3, 10 * 60000))
        return res.status(429).json({ ok: false, error: "Limite de vídeos atingido. Aguarde 10 minutos (proteção dos créditos)." });
      const pin = pinOk(ip, body.pin);
      if (pin.setup) return res.status(503).json({ ok: false, setupNeeded: true, error: "APP_PIN não configurado na Vercel. Sem PIN, o Jarvis não gera vídeo para proteger seus créditos." });
      if (pin.locked) return res.status(429).json({ ok: false, error: "PIN bloqueado por tentativas erradas. Aguarde 10 minutos." });
      if (!pin.ok) return res.status(401).json({ ok: false, error: "PIN incorreto. Nada foi gerado, nenhum crédito gasto." });
      const prompt = String(body.prompt || "").trim().slice(0, 1000);
      if (prompt.length < 3) return res.status(400).json({ ok: false, error: "Descreva o vídeo que você quer." });
      const model = MODELS[body.model] || MODELS.wan;
      const input = { prompt };
      if (body.negativePrompt) input.negative_prompt = String(body.negativePrompt).slice(0, 300);
      const data = await hfFetch(model.providerId + "?_subdomain=queue", { method: "POST", body: JSON.stringify(input) });
      const requestId = data && (data.request_id || data.requestId || data.id);
      if (!requestId) return res.status(502).json({ ok: false, error: "O provedor não devolveu o número do trabalho." });
      return res.json({ ok: true, requestId, model: body.model in MODELS ? body.model : "wan", label: model.label,
        status: "queued", message: "Vídeo na fila do " + model.label + ". Pode levar alguns minutos." });
    }
    if (action === "status") {
      if (!rateLimit(ip + ":status", 120, 10 * 60000))
        return res.status(429).json({ ok: false, error: "Muitas consultas de status. Aguarde." });
      const model = MODELS[body.model];
      const requestId = String(body.requestId || "");
      if (!model || !/^[A-Za-z0-9._-]{4,128}$/.test(requestId))
        return res.status(400).json({ ok: false, error: "Trabalho de vídeo inválido." });
      const base = model.providerId + "/requests/" + encodeURIComponent(requestId);
      const st = await hfFetch(base + "/status?_subdomain=queue", { method: "GET" });
      const status = String((st && st.status) || "").toUpperCase();
      if (status === "COMPLETED") {
        const result = await hfFetch(base + "?_subdomain=queue", { method: "GET" });
        const url = findVideoUrl(result);
        if (!url) return res.json({ ok: true, status: "completed", error: "Vídeo pronto, mas o provedor não devolveu o endereço." });
        return res.json({ ok: true, status: "completed", videoUrl: url });
      }
      if (status === "FAILED" || status === "ERROR")
        return res.json({ ok: true, status: "failed", error: "A geração falhou no provedor." });
      return res.json({ ok: true, status: status === "IN_PROGRESS" ? "processing" : "queued",
        queuePosition: st && st.queue_position != null ? st.queue_position : null });
    }

    if (action === "free-start") {
      // Grátis, mas usa a cota ZeroGPU da conta do Michel: PIN + limite baixo.
      if (!rateLimit(ip + ":free", 3, 10 * 60000))
        return res.status(429).json({ ok: false, error: "Limite de vídeos grátis atingido. Aguarde 10 minutos (proteção da cota)." });
      const pin = pinOk(ip, body.pin);
      if (pin.setup) return res.status(503).json({ ok: false, setupNeeded: true, error: "APP_PIN não configurado na Vercel." });
      if (pin.locked) return res.status(429).json({ ok: false, error: "PIN bloqueado por tentativas erradas. Aguarde 10 minutos." });
      if (!pin.ok) return res.status(401).json({ ok: false, error: "PIN incorreto. Nada foi gerado." });
      const prompt = String(body.prompt || "").trim().slice(0, 1000);
      if (prompt.length < 3) return res.status(400).json({ ok: false, error: "Descreva o vídeo que você quer." });
      const image = typeof body.image === "string" ? body.image : "";
      if (image) {
        if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 2500000)
          return res.status(400).json({ ok: false, error: "Foto inválida ou grande demais. Escolha outra foto." });
        const job = await startWan(image, prompt);
        return res.json({ ok: true, ...job, prompt, message: "Foto recebida. Vídeo na fila grátis do Wan 2.2, dentro do Jarvis." });
      }
      const job = await queueJoin(SPACES.image, [prompt, 0, true, 832, 480, 4]);
      return res.json({ ok: true, stage: "image", session: job.session, prompt,
        message: "Gerando a imagem inicial grátis (FLUX), depois o Wan anima. Tudo dentro do Jarvis, pode levar minutos na fila." });
    }
    if (action === "free-status") {
      if (!rateLimit(ip + ":freestatus", 120, 10 * 60000))
        return res.status(429).json({ ok: false, error: "Muitas consultas. Aguarde." });
      const stage = body.stage === "video" ? "video" : "image";
      const session = String(body.session || "");
      const prompt = String(body.prompt || "").slice(0, 1000);
      if (!/^[a-f0-9]{8,32}$/.test(session))
        return res.status(400).json({ ok: false, error: "Trabalho grátis inválido." });
      const poll = await queuePoll(SPACES[stage], session);
      if (poll.state === "failed") return res.json({ ok: true, status: "failed", error: poll.error });
      if (poll.state !== "completed")
        return res.json({ ok: true, status: poll.state, stage, session, prompt, queuePosition: poll.rank });
      if (stage === "image") {
        const out = poll.data[0] || {};
        const url = typeof out === "string" ? out : out.url;
        if (!url) return res.json({ ok: true, status: "failed", error: "A imagem inicial não veio do Space grátis. Tente de novo ou envie uma foto sua." });
        const imgRes = await fetch(url, { headers: spaceHeaders() });
        if (!imgRes.ok) return res.json({ ok: true, status: "failed", error: "Não consegui baixar a imagem inicial gerada. Tente de novo." });
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > 4000000) return res.json({ ok: true, status: "failed", error: "Imagem inicial grande demais para animar." });
        const mime = imgRes.headers.get("content-type") || "image/jpeg";
        const job = await startWan("data:" + mime + ";base64," + buf.toString("base64"), prompt);
        return res.json({ ok: true, status: "processing", ...job, prompt,
          message: "Imagem inicial pronta! Agora o Wan 2.2 está animando, na fila grátis." });
      }
      const out = poll.data[0] || {};
      const video = typeof out === "string" ? out : out.video;
      if (!video || typeof video !== "string")
        return res.json({ ok: true, status: "failed", error: "O Wan terminou mas não devolveu o vídeo. Tente de novo." });
      if (video.startsWith("data:video"))
        return res.json({ ok: true, status: "completed", videoData: video });
      return res.json({ ok: true, status: "completed", videoUrl: video });
    }
    return res.status(400).json({ ok: false, error: "Ação desconhecida." });
  } catch (e) {
    return res.status(e.setup ? 503 : (e.status || 502)).json({ ok: false, setupNeeded: !!e.setup,
      error: e.message, hint: e.hint || null });
  }
};

module.exports.config = { maxDuration: 60 };
