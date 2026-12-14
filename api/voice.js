"use strict";

const VOICE_ID = "sEvGe9OwdHzYMnAxOHZM";
const MODEL = "eleven_flash_v2_5";
const WINDOW_MS = 60000;
const MAX_REQUESTS = 12;
const buckets = new Map();

function limited(key) {
  const now = Date.now();
  let item = buckets.get(key);
  if (!item || now - item.start >= WINDOW_MS) item = { start: now, count: 0 };
  item.count += 1;
  buckets.set(key, item);
  return item.count > MAX_REQUESTS;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido." });
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "ELEVENLABS_API_KEY não está configurada na Vercel." });

  const forwarded = req.headers["x-forwarded-for"];
  const ip = String(req.headers["x-real-ip"] || (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "").split(",")[0])).trim() || "unknown";
  if (limited(ip)) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ error: "Limite de voz atingido. Aguarde um minuto." });
  }

  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const speed = Number(req.body?.speed ?? 1);
  if (!text || text.length > 1200) return res.status(400).json({ error: "Texto vazio ou acima de 1.200 caracteres." });
  if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.2) return res.status(400).json({ error: "Velocidade inválida." });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let upstream;
    try {
      upstream = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + VOICE_ID + "?output_format=mp3_22050_32", {
        method: "POST",
        headers: { "Content-Type": "application/json", "xi-api-key": apiKey, "Accept": "audio/mpeg" },
        body: JSON.stringify({ text, model_id: MODEL, language_code: "pt", voice_settings: { speed } }),
        signal: controller.signal
      });
    } finally { clearTimeout(timer); }

    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      const message = data?.detail?.message || data?.detail || data?.message || "ElevenLabs recusou a solicitação.";
      return res.status(upstream.status).json({ error: String(message).slice(0, 220) });
    }

    const audio = Buffer.from(await upstream.arrayBuffer());
    if (!audio.length) return res.status(502).json({ error: "ElevenLabs não retornou áudio." });
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", String(audio.length));
    res.setHeader("Content-Disposition", "inline; filename=jarvis-mike-mills.mp3");
    return res.status(200).send(audio);
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return res.status(502).json({ error: timedOut ? "A geração de voz excedeu o tempo limite." : "Não foi possível gerar a voz masculina agora." });
  }
};
