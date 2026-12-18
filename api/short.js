// Criador de vídeo curto do Jarvis (inspirado no MoneyPrinterTurbo, versão leve).
// Ideia -> roteiro em cenas via Gemini (chave só na Vercel). A montagem vertical
// (voz Charon + legenda + animação) acontece no celular, sem servidor de vídeo.
// PIN obrigatório para proteger a cota da IA.
"use strict";
const crypto = require("crypto");
const hits = new Map(), pinFails = new Map();
const ALLOWED = ["https://detiillimichel-max.github.io"];
function cors(req, res) {
  const o = req.headers.origin || "";
  if (ALLOWED.includes(o) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  return false;
}
function rate(ip, max, win) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < win);
  if (list.length >= max) return false;
  list.push(now); hits.set(ip, list); return true;
}
function pinOk(ip, pin) {
  const exp = process.env.APP_PIN || "";
  if (!exp) return { setup: true };
  const rec = pinFails.get(ip) || { count: 0, until: 0 };
  if (rec.until > Date.now()) return { locked: true };
  const a = Buffer.from(String(pin || "")), b = Buffer.from(exp);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    rec.count += 1;
    if (rec.count >= 5) { rec.until = Date.now() + 600000; rec.count = 0; }
    pinFails.set(ip, rec); return {};
  }
  pinFails.delete(ip); return { ok: true };
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let raw = "";
    req.on("data", c => { raw += c; if (raw.length > 20000) reject(new Error("grande")); });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}
function fallbackScenes(idea) {
  return [
    { narration: "Você já pensou nisso? " + idea, caption: idea.slice(0, 60), emoji: "🎬" },
    { narration: "A ideia é simples, mas muda tudo quando a gente presta atenção nos detalhes.", caption: "Preste atenção nos detalhes", emoji: "🔍" },
    { narration: "No fim, quem começa hoje sai na frente de quem só fica pensando.", caption: "Comece hoje", emoji: "🚀" },
    { narration: "Gostou? Compartilha com quem precisa ouvir isso.", caption: "Compartilhe", emoji: "❤️" },
  ];
}
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (cors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Use POST." });
  const ip = String(req.headers["x-forwarded-for"] || "local").split(",")[0].trim();
  if (!rate(ip, 5, 600000)) return res.status(429).json({ ok: false, error: "Limite de vídeos curtos atingido. Aguarde 10 minutos." });
  let body; try { body = await readBody(req); } catch (e) { return res.status(400).json({ ok: false, error: "Pedido inválido." }); }
  const pin = pinOk(ip, body.pin);
  if (pin.setup) return res.status(503).json({ ok: false, error: "APP_PIN não configurado na Vercel." });
  if (pin.locked) return res.status(429).json({ ok: false, error: "PIN bloqueado por tentativas erradas. Aguarde 10 minutos." });
  if (!pin.ok) return res.status(401).json({ ok: false, error: "PIN incorreto. Nada foi gerado." });
  const idea = String(body.idea || "").trim().slice(0, 300);
  if (idea.length < 3) return res.status(400).json({ ok: false, error: "Descreva a ideia do vídeo curto." });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.json({ ok: true, title: idea.slice(0, 60), scenes: fallbackScenes(idea), note: "Roteiro reserva (IA não configurada)." });
  try {
    const prompt = "Crie roteiro de vídeo curto vertical em pt-BR sobre: " + idea +
      ". Responda SOMENTE JSON válido: {\"title\":\"...\",\"scenes\":[{\"narration\":\"frase falada curta\",\"caption\":\"legenda curta\",\"emoji\":\"um emoji\"}]} com 4 a 6 cenas, narração total até 90 palavras, gancho forte na primeira frase, chamada para compartilhar no fim.";
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.8, maxOutputTokens: 900 } }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error("IA " + r.status);
    const text = (((data.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || "").join("") || "";
    const parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
    const scenes = (parsed.scenes || []).slice(0, 6).map(s => ({
      narration: String(s.narration || "").slice(0, 220),
      caption: String(s.caption || s.narration || "").slice(0, 80),
      emoji: String(s.emoji || "🎬").slice(0, 4),
    })).filter(s => s.narration);
    if (!scenes.length) throw new Error("roteiro vazio");
    return res.json({ ok: true, title: String(parsed.title || idea).slice(0, 80), scenes });
  } catch (e) {
    return res.json({ ok: true, title: idea.slice(0, 60), scenes: fallbackScenes(idea), note: "Roteiro reserva: a IA falhou agora (" + e.message + ")." });
  }
};
