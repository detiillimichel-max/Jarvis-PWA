"use strict";

const VOICE_ID = process.env.ELEVENLABS_VOICE_ID || "CwhRBWXzGAHq8TQ4Fs17";
const MODEL_ID = "eleven_flash_v2_5";
const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 10;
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
  if (!text || text.length > 1200) return res.status(400).json({ error: "Texto vazio ou acima de 1.200 caracteres." });

  try {
    const upstream = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(VOICE_ID), {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg"
      },
      body: JSON.stringify({
        text,
        model_id: MODEL_ID,
        voice_settings: { stability: 0.58, similarity_boost: 0.78, style: 0, use_speaker_boost: false, speed: 0.96 }
      })
    });

    if (!upstream.ok) {
      const detail = await upstream.json().catch(() => ({}));
      const message = detail?.detail?.message || detail?.detail?.status || "ElevenLabs não aceitou a voz ou a solicitação.";
      return res.status(upstream.status).json({ error: String(message).slice(0, 240) });
    }

    const audio = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", String(audio.length));
    res.setHeader("Content-Disposition", "inline; filename=jarvis.mp3");
    return res.status(200).send(audio);
  } catch (_) {
    return res.status(502).json({ error: "Não foi possível gerar a voz neural agora." });
  }
};
