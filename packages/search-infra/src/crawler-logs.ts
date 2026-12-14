/**
 * AI & Search Crawler Server Log Analyzer.
 * Adapted from yaojingang/GEOInflow (MIT, 7007a2f533e6), allinurl/goaccess (MIT),
 * and OpenAI official crawler documentation (developers.openai.com/api/docs/bots).
 */

export type BotClass =
  | 'ai_search_indexing'
  | 'ai_user_fetch'
  | 'ai_training'
  | 'traditional_search'
  | 'human_ai_referral'
  | 'human_organic'
  | 'other';

export interface BotSignature {
  name: string;
  vendor: string;
  botClass: BotClass;
  pattern: RegExp;
}

export const CRAWLER_SIGNATURES: readonly BotSignature[] = [
  { name: 'OAI-SearchBot', vendor: 'OpenAI', botClass: 'ai_search_indexing', pattern: /OAI-SearchBot/i },
  { name: 'ChatGPT-User', vendor: 'OpenAI', botClass: 'ai_user_fetch', pattern: /ChatGPT-User/i },
  { name: 'GPTBot', vendor: 'OpenAI', botClass: 'ai_training', pattern: /GPTBot/i },
  { name: 'Claude-SearchBot', vendor: 'Anthropic', botClass: 'ai_search_indexing', pattern: /Claude-SearchBot/i },
  { name: 'Claude-User', vendor: 'Anthropic', botClass: 'ai_user_fetch', pattern: /Claude-User/i },
  { name: 'ClaudeBot', vendor: 'Anthropic', botClass: 'ai_training', pattern: /ClaudeBot|anthropic-ai/i },
  { name: 'PerplexityBot', vendor: 'Perplexity', botClass: 'ai_search_indexing', pattern: /PerplexityBot/i },
  { name: 'Perplexity-User', vendor: 'Perplexity', botClass: 'ai_user_fetch', pattern: /Perplexity-User/i },
  { name: 'Google-Extended', vendor: 'Google', botClass: 'ai_training', pattern: /Google-Extended/i },
  { name: 'Googlebot', vendor: 'Google', botClass: 'traditional_search', pattern: /Googlebot/i },
  { name: 'Bingbot', vendor: 'Microsoft', botClass: 'traditional_search', pattern: /bingbot/i },
  { name: 'Applebot-Extended', vendor: 'Apple', botClass: 'ai_training', pattern: /Applebot-Extended/i },
  { name: 'Bytespider', vendor: 'ByteDance', botClass: 'ai_training', pattern: /Bytespider/i },
  { name: 'CCBot', vendor: 'CommonCrawl', botClass: 'ai_training', pattern: /CCBot/i },
];

const AI_REFERRER_PATTERNS: ReadonlyArray<{ source: string; pattern: RegExp }> = [
  { source: 'ChatGPT', pattern: /(?:^|\.)(?:chatgpt\.com|chat\.openai\.com)$/i },
  { source: 'Perplexity', pattern: /(?:^|\.)(?:perplexity\.ai)$/i },
  { source: 'Claude', pattern: /(?:^|\.)(?:claude\.ai)$/i },
  { source: 'Gemini', pattern: /(?:^|\.)(?:gemini\.google\.com)$/i },
  { source: 'Copilot', pattern: /(?:^|\.)(?:copilot\.microsoft\.com)$/i },
  { source: 'Grok', pattern: /(?:^|\.)(?:grok\.com|x\.ai)$/i },
];

export interface ParsedLogEntry {
  ip: string;
  timestamp: string;
  method: string;
  path: string;
  statusCode: number;
  bytes: number;
  referrer: string;
  userAgent: string;
  botName: string | null;
  botClass: BotClass;
  aiReferrer: string | null;
}

export interface CrawlerLogSummary {
  totalLines: number;
  parsedLines: number;
  byBot: Record<string, { vendor: string; botClass: BotClass; hits: number; errors: number }>;
  byClass: Record<BotClass, number>;
  aiReferrals: Record<string, number>;
  blockedOrErrorPaths: Array<{ path: string; statusCode: number; botName: string; count: number }>;
}

// Standard Combined Log Format: IP - - [ts] "METHOD /path HTTP/1.1" status bytes "ref" "ua"
const COMBINED_LOG_RE =
  /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"(\S+)\s+(\S+)(?:\s+[^"]*)?"\s+(\d{3})\s+(\S+)\s+"([^"]*)"\s+"([^"]*)"/;

export function classifyUserAgentAndReferrer(userAgent: string, referrer: string): {
  botName: string | null;
  vendor: string;
  botClass: BotClass;
  aiReferrer: string | null;
} {
  for (const sig of CRAWLER_SIGNATURES) {
    if (sig.pattern.test(userAgent)) {
      return { botName: sig.name, vendor: sig.vendor, botClass: sig.botClass, aiReferrer: null };
    }
  }
  let host = '';
  try {
    const url = new URL(referrer);
    if (url.protocol === 'http:' || url.protocol === 'https:') host = url.hostname.replace(/\.$/, '');
  } catch { /* Absent or malformed referrers carry no evidence of the referring host. */ }
  for (const ref of AI_REFERRER_PATTERNS) {
    if (ref.pattern.test(host)) {
      return { botName: null, vendor: ref.source, botClass: 'human_ai_referral', aiReferrer: ref.source };
    }
  }
  if (/(?:^|\.)(?:google\.[a-z]{2,3}(?:\.[a-z]{2})?|bing\.com|duckduckgo\.com|search\.yahoo\.[a-z]{2,3})$/i.test(host)) {
    return { botName: null, vendor: 'Organic', botClass: 'human_organic', aiReferrer: null };
  }
  return { botName: null, vendor: 'Unknown', botClass: 'other', aiReferrer: null };
}

export function analyzeServerLogs(
  rawLogs: string,
  onHit?: (hit: ReturnType<typeof classifyUserAgentAndReferrer>, statusCode: number) => void,
): CrawlerLogSummary {
  const lines = rawLogs.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const byBot: CrawlerLogSummary['byBot'] = {};
  const byClass: Record<BotClass, number> = {
    ai_search_indexing: 0,
    ai_user_fetch: 0,
    ai_training: 0,
    traditional_search: 0,
    human_ai_referral: 0,
    human_organic: 0,
    other: 0,
  };
  const aiReferrals: Record<string, number> = {};
  const errorPathMap = new Map<string, { path: string; statusCode: number; botName: string; count: number }>();

  let parsedLines = 0;

  for (const line of lines) {
    const m = COMBINED_LOG_RE.exec(line);
    if (!m) continue;
    parsedLines += 1;
    const path = m[4]!;
    const statusCode = Number(m[5]);
    const referrer = m[7] ?? '';
    const userAgent = m[8] ?? '';

    const cls = classifyUserAgentAndReferrer(userAgent, referrer);
    byClass[cls.botClass] += 1;
    if (cls.botName || cls.aiReferrer) onHit?.(cls, statusCode);

    if (cls.botName) {
      const existing = byBot[cls.botName] ?? {
        vendor: cls.vendor,
        botClass: cls.botClass,
        hits: 0,
        errors: 0,
      };
      existing.hits += 1;
      if (statusCode >= 400) {
        existing.errors += 1;
        const errKey = `${cls.botName}|${statusCode}|${path}`;
        const prev = errorPathMap.get(errKey) ?? { path, statusCode, botName: cls.botName, count: 0 };
        prev.count += 1;
        errorPathMap.set(errKey, prev);
      }
      byBot[cls.botName] = existing;
    }

    if (cls.aiReferrer) {
      aiReferrals[cls.aiReferrer] = (aiReferrals[cls.aiReferrer] ?? 0) + 1;
    }
  }

  return {
    totalLines: lines.length,
    parsedLines,
    byBot,
    byClass,
    aiReferrals,
    blockedOrErrorPaths: Array.from(errorPathMap.values()).sort((a, b) => b.count - a.count),
  };
}
