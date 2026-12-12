"use strict";

const MODEL = "gemini-3.8-flash-lite-tts";
const ALLOWED_VOICES = new Set(["Achird","Algenib","Algieba","Alnilam","Charon","Enceladus","Fenrir","Iapetus","Orus","Puck","Rasalgethi","Sadachbia","Sadaltager","Schedar","Umbriel","Zubenelgenubi"]);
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

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "GEMINI_API_KEY não está configurada na Vercel." });

  const forwarded = req.headers["x-forwarded-for"];
  const ip = String(req.headers["x-real-ip"] || (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "").split(",")[0])).trim() || "unknown";
  if (limited(ip)) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ error: "Limite de voz atingido. Aguarde um minuto." });
  }

  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const voice = typeof req.body?.voice === "string" && ALLOWED_VOICES.has(req.body.voice) ? req.body.voice : "Algieba";
  const speed = Number(req.body?.speed ?? 1);
  if (!text || text.length > 1200) return res.status(400).json({ error: "Texto vazio ou acima de 1.200 caracteres." });
  if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.2) return res.status(400).json({ error: "Velocidade inválida." });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let upstream;
    try {
      upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts: [{
              text,
              speechMetadata: {
                style: "Male Brazilian Portuguese voice, warm, smooth, confident personal assistant, natural conversational delivery, neutral pace at " + speed.toFixed(1) + "x."
              }
            }]
          }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              languageCode: "pt-BR",
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
            }
          }
        }),
        signal: controller.signal
      });
    } finally { clearTimeout(timer); }

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const message = data?.error?.message || "Gemini TTS recusou a solicitação.";
      return res.status(upstream.status).json({ error: String(message).slice(0, 220) });
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find(part => part?.inlineData?.data && String(part.inlineData.mimeType || "").startsWith("audio/"));
    if (!audioPart) return res.status(502).json({ error: "Gemini TTS não retornou áudio compatível." });

    const audio = Buffer.from(audioPart.inlineData.data, "base64");
    res.setHeader("Content-Type", audioPart.inlineData.mimeType || "audio/wav");
    res.setHeader("Content-Length", String(audio.length));
    res.setHeader("Content-Disposition", "inline; filename=jarvis-voice.wav");
    return res.status(200).send(audio);
  } catch (_) {
    return res.status(502).json({ error: "Não foi possível gerar a voz masculina agora." });
  }
};
