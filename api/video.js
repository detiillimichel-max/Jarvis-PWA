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
    return res.status(400).json({ ok: false, error: "Ação desconhecida." });
  } catch (e) {
    return res.status(e.setup ? 503 : (e.status || 502)).json({ ok: false, setupNeeded: !!e.setup,
      error: e.message, hint: e.hint || null });
  }
};
