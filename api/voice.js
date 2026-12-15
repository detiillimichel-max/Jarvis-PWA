// Voz principal do Jarvis: Gemini TTS, voz masculina grave Charon (padrão).
// A chave fica só no servidor da Vercel (GEMINI_API_KEY), nunca no navegador.
const VOICES = ["Charon", "Algieba", "Fenrir", "Orus"];
const MODELS = ["gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];
const hits = new Map();
// Remove diretivas de palco, markdown, código e URLs: só a resposta final é falada.
function cleanSpokenText(value) {
  return String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*(voz|tom|fale|fake|masculin|feminin|sussurr|grit)[^)]*\)/gi, " ")
    .replace(/^\s*(fale|fake|leia|diga)\b[^:]{0,80}:\s*/i, "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_#>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wavFromPcm(pcm, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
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

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido." });
  const ip = String(req.headers["x-forwarded-for"] || "local").split(",")[0].trim();
  const now = Date.now(); const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (list.length >= 20) return res.status(429).json({ error: "Muitas chamadas de voz. Aguarde um minuto." });
  list.push(now); hits.set(ip, list);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "GEMINI_API_KEY não configurada na Vercel." });
  const text = cleanSpokenText(req.body?.text).slice(0, 1200);
  if (!text) return res.status(400).json({ error: "Texto vazio." });
  const voice = VOICES.includes(req.body?.voice) ? req.body.voice : "Charon";
  let lastError = "Gemini TTS indisponível.";
  for (const model of MODELS) {
    try {
      const upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          // Só o texto final: nenhuma instrução de estilo, senão o TTS lê a instrução em voz alta.
          contents: [{ parts: [{ text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
        })
      });
      const data = await upstream.json().catch(() => ({}));
      const part = data?.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
      if (upstream.ok && part) {
        const pcm = Buffer.from(part.inlineData.data, "base64");
        const mime = String(part.inlineData.mimeType || "");
        const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
        res.setHeader("Content-Type", mime.includes("wav") ? "audio/wav" : "audio/wav");
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).send(mime.includes("wav") ? pcm : wavFromPcm(pcm, rate));
      }
      lastError = data?.error?.message || ("Gemini TTS recusou (" + upstream.status + ").");
      if (![400, 404].includes(upstream.status)) break;
    } catch (e) { lastError = e.message; }
  }
  return res.status(502).json({ error: lastError });
};
