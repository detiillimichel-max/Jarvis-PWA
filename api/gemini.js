"use strict";

const MODEL = "gemini-3.5-flash-lite";
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 20;
const MAX_BODY_BYTES = 20 * 1024;
const requestBuckets = new Map();

function getClientKey(req) {
  const trustedIp = req.headers["x-real-ip"];
  const forwarded = req.headers["x-forwarded-for"];
  const ip = String(trustedIp || (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "").split(",")[0])).trim();
  return ip || "unknown";
}

function isRateLimited(key, now) {
  const current = requestBuckets.get(key) || { start: now, count: 0 };
  if (now - current.start >= WINDOW_MS) {
    current.start = now;
    current.count = 0;
  }
  current.count += 1;
  requestBuckets.set(key, current);
  if (requestBuckets.size > 5000) {
    for (const [k, value] of requestBuckets) {
      if (now - value.start >= WINDOW_MS) requestBuckets.delete(k);
    }
  }
  return current.count > MAX_REQUESTS;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "A chave GEMINI_API_KEY não está configurada na Vercel." });
  }

  const now = Date.now();
  if (isRateLimited(getClientKey(req), now)) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ error: "Limite temporário atingido. Aguarde um minuto e tente novamente." });
  }

  const payload = req.body;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.contents)) {
    return res.status(400).json({ error: "Formato de mensagem inválido." });
  }

  let bodySize;
  try { bodySize = Buffer.byteLength(JSON.stringify(payload), "utf8"); }
  catch (_) { return res.status(400).json({ error: "Mensagem inválida." }); }
  if (bodySize > MAX_BODY_BYTES) {
    return res.status(413).json({ error: "Mensagem muito grande. Reduza o histórico e tente novamente." });
  }
  if (payload.contents.length > 12) {
    return res.status(400).json({ error: "Histórico acima do limite permitido." });
  }

  for (const item of payload.contents) {
    const text = (item?.parts || []).map(part => typeof part.text === "string" ? part.text : "").join("");
    if (text.length > 5000) return res.status(400).json({ error: "Cada mensagem deve ter até 5.000 caracteres." });
  }

  try {
    const upstream = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: payload.systemInstruction,
          contents: payload.contents,
          generationConfig: { maxOutputTokens: 500 }
        })
      }
    );

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const message = data?.error?.message || "O serviço Gemini recusou a solicitação.";
      return res.status(upstream.status).json({ error: message });
    }
    return res.status(200).json(data);
  } catch (_) {
    return res.status(502).json({ error: "Não foi possível conectar ao serviço Gemini." });
  }
};
