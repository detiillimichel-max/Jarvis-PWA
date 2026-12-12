"use strict";

const MODEL = "gemini-3.5-flash-lite";

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "A chave GEMINI_API_KEY ainda não foi configurada nas variáveis de ambiente da Vercel."
    });
  }

  const payload = req.body;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.contents)) {
    return res.status(400).json({ error: "Formato de mensagem inválido." });
  }
  if (payload.contents.length > 12) {
    return res.status(400).json({ error: "Histórico de conversa acima do limite." });
  }

  try {
    const upstream = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: payload.systemInstruction,
          contents: payload.contents
        })
      }
    );

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const message = data?.error?.message || "O serviço Gemini recusou a solicitação.";
      return res.status(upstream.status).json({ error: message });
    }
    return res.status(200).json(data);
  } catch (_error) {
    return res.status(502).json({ error: "Não foi possível conectar ao serviço Gemini." });
  }
};
