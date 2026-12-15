"use strict";

const { githubTest } = require("./_github");
const githubWrite = require("./github-write");

const WINDOW_MS = 60 * 1000;
const MAX_TESTS = 8;
const buckets = new Map();

function limited(key) {
  const now = Date.now();
  const item = buckets.get(key) || { start: now, count: 0 };
  if (now - item.start >= WINDOW_MS) { item.start = now; item.count = 0; }
  item.count += 1;
  buckets.set(key, item);
  return item.count > MAX_TESTS;
}

async function call(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } finally { clearTimeout(timer); }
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

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, message: "Use POST." });
  }
  const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ ok: false, message: "Muitos testes. Aguarde um minuto." });

  const service = req.body?.service;
  if (service === "github") {
    // GitHub nao exige chave: publico sem token, privado com GITHUB_TOKEN na Vercel.
    try { return res.status(200).json(await githubTest()); }
    catch (_) { return res.status(200).json({ ok: false, configured: !!process.env.GITHUB_TOKEN, message: "Não foi possível concluir o teste do GitHub. Tente novamente." }); }
  }
  if (service === "githubwrite") {
    // So consulta a configuracao (status): nao escreve nada nem gasta cota de IA.
    const setup = githubWrite._test.setupState();
    const configured = setup.hasToken && setup.hasPin;
    return res.status(200).json({ ok: configured, configured,
      message: configured
        ? "Escrita no GitHub configurada, sempre com proposta, aprovação e PIN. Permitidos: " + setup.allowlist.join(", ") + "."
        : "Escrita aguardando configuração na Vercel: " + [!setup.hasToken && "GITHUB_TOKEN", !setup.hasPin && "APP_PIN"].filter(Boolean).join(" e ") + ". Sem isso, só proposta, nada é escrito." });
  }
  const configs = {
    gemini: process.env.GEMINI_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    tavily: process.env.TAVILY_API_KEY,
    serper: process.env.SERPER_API_KEY,
    firecrawl: process.env.FIRECRAWL_API_KEY,
    huggingface: process.env.HUGGINGFACE_API_KEY
  };
  if (!Object.prototype.hasOwnProperty.call(configs, service)) return res.status(400).json({ ok: false, message: "Serviço inválido." });
  if (!configs[service]) return res.status(200).json({ ok: false, configured: false, message: "Chave não cadastrada na Vercel." });

  try {
    let result;
    if (service === "gemini") {
      result = await call("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": configs.gemini },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Responda apenas: OK" }] }], generationConfig: { maxOutputTokens: 8 } })
      });
      if (result.ok && result.data?.candidates?.length) return res.status(200).json({ ok: true, configured: true, message: "Gemini respondeu." });
    } else if (service === "groq" || service === "openrouter") {
      const isGroq = service === "groq";
      result = await call(isGroq ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + configs[service], "Content-Type": "application/json", "HTTP-Referer": "https://detiillimichel-max.github.io/Jarvis-PWA/", "X-Title": "Jarvis PWA service test" },
        body: JSON.stringify({ model: isGroq ? "llama-3.3-70b-versatile" : "openrouter/auto", messages: [{ role: "user", content: "Responda apenas OK." }], max_tokens: 8 })
      });
      if (result.ok && result.data?.choices?.[0]?.message?.content) return res.status(200).json({ ok: true, configured: true, message: (isGroq ? "Groq" : "OpenRouter") + " respondeu." });
    } else if (service === "tavily") {
      result = await call("https://api.tavily.com/search", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: configs.tavily, query: "Teste de conectividade", search_depth: "basic", max_results: 1 })
      });
      if (result.ok && Array.isArray(result.data?.results)) return res.status(200).json({ ok: true, configured: true, message: "Tavily realizou uma pesquisa de teste." });
    } else if (service === "serper") {
      result = await call("https://google.serper.dev/search", {
        method: "POST", headers: { "X-API-KEY": configs.serper, "Content-Type": "application/json" },
        body: JSON.stringify({ q: "Teste de conectividade", num: 1, gl: "br", hl: "pt-br" })
      });
      if (result.ok && Array.isArray(result.data?.organic)) return res.status(200).json({ ok: true, configured: true, message: "Serper realizou uma pesquisa de teste." });
    } else if (service === "firecrawl") {
      result = await call("https://api.firecrawl.dev/v2/scrape", {
        method: "POST", headers: { "Authorization": "Bearer " + configs.firecrawl, "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com", formats: ["markdown"] })
      }, 20000);
      if (result.ok && (result.data?.data?.markdown || result.data?.markdown)) return res.status(200).json({ ok: true, configured: true, message: "Firecrawl extraiu a página de teste." });

    } else if (service === "huggingface") {
      result = await call("https://huggingface.co/api/whoami-v2", { headers: { "Authorization": "Bearer " + configs.huggingface } });
      if (result.ok && result.data) return res.status(200).json({ ok: true, configured: true, message: "Hugging Face autenticou. Modelos ainda não estão integrados ao Jarvis." });
    }
    const status = result?.status || 502;
    return res.status(200).json({ ok: false, configured: true, message: "O serviço recusou o teste (HTTP " + status + "). Confira a chave, permissões, saldo e limites na plataforma." });
  } catch (_) {
    return res.status(200).json({ ok: false, configured: true, message: "Não foi possível concluir o teste. Verifique a conexão e tente novamente." });
  }
};
