"use strict";

// Leitura do GitHub do Michel (somente leitura).
// Repositorios publicos funcionam sem token. Para os privados, cadastre
// GITHUB_TOKEN nas variaveis de ambiente da Vercel (token fine-grained,
// somente leitura). O token nunca vai para o navegador nem para o chat.

const OWNER = "detiillimichel-max";
const CACHE_MS = 60 * 1000;
const cache = new Map();

const ALIASES = [
  [/\bsherlock\b/, "Sherlock-busca-"],
  [/pictures[ -]?filmes/, "Pictures-Filmes"],
  [/jarvis[ -]?pwa/, "Jarvis-PWA"],
  [/oio[ -]?vibe/, "oio-vibe-hub"],
  [/oio[ -]?fam/, "oio-fam"],
  [/tv[ -]?brasil/, "TV-BRASIL-PLAY-"],
  [/\bpwatv\b/, "PWATV"],
  [/leitura[ -]?rota/, "LeituraRota"],
  [/pwa[ -]?compras/, "PWA-Compras"]
];

function normalize(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function detectRepo(text) {
  const t = normalize(text);
  for (const [pattern, repo] of ALIASES) if (pattern.test(t)) return repo;
  // "repositorio do jarvis", "workflow do jarvis"
  if (/\b(repositorio|repo|workflow|actions|github)\b[^.?!]*\bjarvis\b/.test(t) ||
      /\bjarvis\b[^.?!]*\b(repositorio|repo|workflow|actions|github)\b/.test(t)) return "Jarvis-PWA";
  const named = t.match(/\b(?:repositorio|repo|workflow|actions)\s+(?:do|da|de|no|na)?\s*([a-z0-9][a-z0-9_.-]{1,60})/);
  if (named && !["meu", "minha", "ultimo", "ultima", "github", "michel"].includes(named[1])) return named[1];
  return null;
}

function mentionsGitHub(text) {
  const t = normalize(text);
  if (detectRepo(text)) return true;
  return /\b(github|repositorios?|repos?|workflows?|actions|commits?|push)\b/.test(t);
}

async function gh(path) {
  const now = Date.now();
  const hit = cache.get(path);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const headers = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Jarvis-PWA"
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.GITHUB_TOKEN;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let value;
  try {
    const response = await fetch("https://api.github.com" + path, { headers, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    value = { ok: response.ok, status: response.status, data, reset: response.headers.get("x-ratelimit-reset") };
  } catch (_) {
    value = { ok: false, status: 0, data: {}, reset: null };
  } finally { clearTimeout(timer); }
  if (cache.size > 100) cache.clear();
  cache.set(path, { at: now, value });
  return value;
}

function fmtDate(iso) {
  if (!iso) return "data desconhecida";
  try {
    return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  } catch (_) { return String(iso); }
}

const CONCLUSION = {
  success: "deu certo (verde)",
  failure: "deu erro (vermelho)",
  cancelled: "foi cancelado",
  skipped: "foi pulado",
  timed_out: "passou do tempo limite",
  action_required: "aguarda aprovação",
  neutral: "terminou neutro"
};
const STATUS = {
  queued: "na fila",
  in_progress: "rodando agora",
  waiting: "aguardando",
  requested: "solicitado",
  pending: "pendente",
  completed: "concluído"
};

function rateLimitNote(result) {
  const when = result.reset ? fmtDate(new Date(Number(result.reset) * 1000).toISOString()) : "daqui a pouco";
  return "O GitHub atingiu o limite de consultas " +
    (process.env.GITHUB_TOKEN ? "" : "do modo público (sem token) ") +
    "e libera de novo por volta de " + when + ", horário de Brasília. Avise isso com calma e não invente status.";
}

async function repoContext(repo) {
  const base = "/repos/" + OWNER + "/" + encodeURIComponent(repo);
  const [info, runs, commits] = await Promise.all([
    gh(base),
    gh(base + "/actions/runs?per_page=3"),
    gh(base + "/commits?per_page=1")
  ]);
  if (!info.ok) {
    if (info.status === 403 || info.status === 429) return rateLimitNote(info);
    if (info.status === 404) {
      return "O repositório " + repo + " não foi encontrado em modo " +
        (process.env.GITHUB_TOKEN ? "com token" : "público") +
        ". Pode ser privado (precisa do GITHUB_TOKEN somente leitura na Vercel) ou o nome pode estar diferente. Diga isso sem inventar status.";
    }
    return "Não foi possível consultar o repositório " + repo + " no GitHub agora (HTTP " + info.status + "). Admita e não invente.";
  }
  const r = info.data;
  const lines = [
    "Repositório " + r.name + " (" + (r.private ? "privado" : "público") + ")" +
      (r.language ? ", linguagem principal " + r.language : "") +
      ", atualizado em " + fmtDate(r.pushed_at || r.updated_at) + "."
  ];
  const lastCommit = Array.isArray(commits.data) ? commits.data[0] : null;
  if (lastCommit) {
    const msg = String(lastCommit.commit?.message || "").split("\n")[0].slice(0, 140);
    lines.push("Último commit em " + fmtDate(lastCommit.commit?.author?.date) + ": " + msg);
  }
  const workflowRuns = runs.ok && Array.isArray(runs.data?.workflow_runs) ? runs.data.workflow_runs : [];
  if (workflowRuns.length) {
    lines.push("Últimas execuções do GitHub Actions:");
    for (const run of workflowRuns) {
      const state = run.status === "completed"
        ? (CONCLUSION[run.conclusion] || run.conclusion || "concluído")
        : (STATUS[run.status] || run.status);
      lines.push("- Workflow " + (run.name || "sem nome") + ", execução número " + run.run_number +
        ", " + state + ", em " + fmtDate(run.created_at) + ", branch " + (run.head_branch || "principal") + ".");
    }
  } else if (runs.ok) {
    lines.push("Nenhuma execução do GitHub Actions registrada neste repositório.");
  }
  return lines.join("\n");
}

async function recentReposContext() {
  const path = process.env.GITHUB_TOKEN
    ? "/user/repos?sort=updated&per_page=8&affiliation=owner"
    : "/users/" + OWNER + "/repos?sort=updated&per_page=8&type=owner";
  const result = await gh(path);
  if (!result.ok) {
    if (result.status === 403 || result.status === 429) return rateLimitNote(result);
    return "Não foi possível listar os repositórios do GitHub agora (HTTP " + result.status + "). Admita e não invente.";
  }
  const repos = Array.isArray(result.data) ? result.data : [];
  if (!repos.length) return "Nenhum repositório encontrado na consulta ao GitHub.";
  const lines = ["Repositórios mais recentes de " + OWNER + " no GitHub" +
    (process.env.GITHUB_TOKEN ? " (com token, incluindo privados):" : " (modo público, só os públicos):")];
  for (const r of repos) {
    lines.push("- " + r.name + " (" + (r.private ? "privado" : "público") + ")" +
      (r.language ? ", " + r.language : "") + ", atualizado em " + fmtDate(r.pushed_at || r.updated_at) + ".");
  }
  lines.push("Se a pergunta for sobre workflow de um repositório específico e ele não estiver claro, pergunte qual repositório.");
  return lines.join("\n");
}

// Retorna "" quando a pergunta nao e sobre GitHub (nao gasta consulta).
async function getGitHubContext(latestText, historyTexts) {
  let repo = detectRepo(latestText);
  const asks = mentionsGitHub(latestText);
  if (!asks && !repo) return "";
  if (!repo && Array.isArray(historyTexts)) {
    for (const text of [...historyTexts].reverse()) {
      repo = detectRepo(text);
      if (repo) break;
    }
  }
  try {
    return repo ? await repoContext(repo) : await recentReposContext();
  } catch (_) {
    return "Não foi possível consultar o GitHub agora. Admita e não invente status de workflow.";
  }
}

async function githubTest() {
  if (process.env.GITHUB_TOKEN) {
    const result = await gh("/user");
    if (result.ok) {
      return { ok: true, configured: true, mode: "token",
        message: "GitHub conectado com token (" + (result.data.login || OWNER) + "). Repositórios privados incluídos; escrita só com proposta, aprovação e PIN." };
    }
    if (result.status === 403 || result.status === 429) {
      return { ok: false, configured: true, mode: "token", message: "GitHub: limite de consultas atingido. Tente de novo daqui a pouco." };
    }
    return { ok: false, configured: true, mode: "token",
      message: "O token do GitHub foi recusado (HTTP " + result.status + "). Confira o GITHUB_TOKEN na Vercel, sem colar o token aqui." };
  }
  const result = await gh("/users/" + OWNER);
  if (result.ok) {
    return { ok: true, configured: false, mode: "public",
      message: "GitHub conectado em modo público: lê os repositórios públicos de " + OWNER + ". Para os privados e para escrita com aprovação, cadastre GITHUB_TOKEN e APP_PIN na Vercel." };
  }
  if (result.status === 403 || result.status === 429) {
    return { ok: false, configured: false, mode: "public",
      message: "GitHub em modo público, mas o limite de consultas foi atingido. Tente de novo daqui a pouco." };
  }
  return { ok: false, configured: false, mode: "public",
    message: "Não foi possível falar com o GitHub agora (HTTP " + result.status + ")." };
}

module.exports = { getGitHubContext, githubTest, mentionsGitHub };
