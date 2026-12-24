// A model marker is a suggestion. Only the user can approve a public query.
import { REVIEW_QUERY } from './research.mjs';
import { SEARCH_MARKER, OLLAMA_SEARCH_URL } from './demo-search.mjs';

export function searchTurn(text, line) {
  if (!String(text).trimStart().startsWith(SEARCH_MARKER)) return text;
  line?.({type:'delta',text:REVIEW_QUERY});
  return REVIEW_QUERY;
}

// The search endpoint receives the bearer key, so only Ollama's own (or the node's configured
// Ollama, which already gets the key) may be named in config.
export function searchUrlOf(cfg) {
  const u = cfg.demo && typeof cfg.demo.web_search_url === 'string' ? cfg.demo.web_search_url : '';
  if (!u) return OLLAMA_SEARCH_URL;
  const ok = [new URL(OLLAMA_SEARCH_URL).origin, cfg.ollama_url && new URL(cfg.ollama_url).origin].filter(Boolean);
  let origin = ''; try { origin = new URL(u).origin; } catch { origin = ''; /* not a URL: refused below */ }
  if (!ok.includes(origin)) throw new Error('demo.web_search_url must be on ollama.com or ollama_url · 搜索地址必须是 Ollama 的');
  return u;
}
