import type { BrandDetectionResult } from '@ownvero-rank/contracts';

/**
 * High-precision deterministic Brand & Entity Detector (target: ≥98% precision).
 * Adapted from elmohq/elmo (MIT, d8dda67d28bd) mention-judge principles with strict
 * token boundary matching, acronym case-sensitivity, disambiguation blocklists,
 * negation awareness, and sentence-level evidence extraction.
 */

export interface BrandDetectionConfig {
  brandName: string;
  aliases?: readonly string[];
  primaryDomain?: string;
  /** Optional terms that look similar to the brand but represent unrelated entities. */
  disambiguationExclusions?: readonly string[];
  /** Competitor names to accurately compute ordinal position rank in recommendation lists. */
  competitorNames?: readonly string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const POSITIVE_CUES =
  /\b(recommended|recommend|top choice|best|leading|reliable|trusted|accredited|transparent|strong|popular|standout|specialises|specializes|excellent|well-reviewed|notable|preferred|ideal)\b/i;
const NEGATIVE_CUES =
  /\b(avoid|not recommended|poor|unreliable|complaints|overpriced|lacks|missing|outdated|issues with|problems with|worse|weak|does not offer|doesn't offer)\b/i;
const RECOMMENDATION_CUES =
  /\b(recommend|recommended|top choice|best option|leading provider|standout choice|consider|go with|top pick|1\.|first choice|ideal for|well-suited|frequently cited)\b/i;
const NEGATED_RECOMMENDATION_RE =
  /\b(cannot recommend|not recommend|do not recommend|don't recommend|would not recommend|avoid)\b/i;

function buildAliasRegex(alias: string): RegExp {
  const trimmed = alias.trim();
  // Short all-caps acronyms (<=5 letters like "SWDR", "SEO") require case-sensitive exact token match
  // so lowercase substrings or unrelated words never trigger false positives.
  const isShortAcronym = /^[A-Z0-9]{2,5}$/.test(trimmed);
  const pattern = `(?<![\\p{L}\\p{N}_-])(${escapeRegExp(trimmed)})(?![\\p{L}\\p{N}_-])`;
  return new RegExp(pattern, isShortAcronym ? 'gu' : 'giu');
}

export function detectBrandInText(
  rawText: string,
  config: BrandDetectionConfig,
): BrandDetectionResult {
  let text = rawText;

  // Mask explicit disambiguation exclusions before matching (e.g. "Signal Hill" or "signal-to-noise" when tracking brand "Ownvero Rank")
  for (const excl of config.disambiguationExclusions ?? []) {
    if (!excl.trim()) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(${escapeRegExp(excl.trim())})(?![\\p{L}\\p{N}])`, 'giu');
    text = text.replace(re, ' __EXCLUDED_ENTITY__ ');
  }

  // Strip raw URLs when doing prose entity matching (citations are tracked separately in citation-extractor)
  // except if the brand's own domain appears verbatim as a brand reference
  const textWithoutUrls = text.replace(/https?:\/\/[^\s)>\]]+/gi, (url) => {
    if (config.primaryDomain && url.toLowerCase().includes(config.primaryDomain.toLowerCase())) {
      return ` ${config.primaryDomain} `;
    }
    return ' ';
  });

  const candidates = Array.from(
    new Set(
      [config.brandName, ...(config.aliases ?? [])]
        .map((a) => a.trim())
        .filter((a) => a.length >= 2),
    ),
  );

  const matchedAliases: string[] = [];
  let firstMatchIndex = Number.POSITIVE_INFINITY;

  for (const alias of candidates) {
    const re = buildAliasRegex(alias);
    const match = re.exec(textWithoutUrls);
    if (match) {
      matchedAliases.push(alias);
      if (match.index < firstMatchIndex) {
        firstMatchIndex = match.index;
      }
    }
  }

  if (matchedAliases.length === 0) {
    return {
      mentioned: false,
      recommended: false,
      matchedAliases: [],
      sentiment: 'neutral',
      sentimentScore: 0,
      positionRank: null,
      confidence: 0.99,
      evidenceSpans: [],
    };
  }

  const sentences = splitSentences(textWithoutUrls);
  const evidenceSpans: string[] = [];
  let posHits = 0;
  let negHits = 0;
  let recommended = false;

  for (const sentence of sentences) {
    const sentenceMatchesBrand = matchedAliases.some((alias) => buildAliasRegex(alias).test(sentence));
    if (!sentenceMatchesBrand) continue;
    evidenceSpans.push(sentence.slice(0, 260));

    const hasNegRec = NEGATED_RECOMMENDATION_RE.test(sentence);
    const hasNeg = NEGATIVE_CUES.test(sentence);
    const hasPos = POSITIVE_CUES.test(sentence);
    const hasRec = RECOMMENDATION_CUES.test(sentence);

    if (hasNeg || hasNegRec) {
      negHits += 1;
    } else if (hasPos) {
      posHits += 1;
    }

    if (hasRec && !hasNegRec && !hasNeg) {
      recommended = true;
    }
  }

  // Compute ordinal position rank relative to mentioned competitors
  let positionRank = 1;
  for (const comp of config.competitorNames ?? []) {
    if (!comp.trim()) continue;
    const compMatch = buildAliasRegex(comp).exec(textWithoutUrls);
    if (compMatch && compMatch.index < firstMatchIndex) {
      positionRank += 1;
    }
  }

  let sentiment: BrandDetectionResult['sentiment'] = 'neutral';
  let sentimentScore = 0;
  if (posHits > 0 && negHits > 0) {
    sentiment = 'mixed';
    sentimentScore = Math.round(((posHits - negHits) / (posHits + negHits)) * 100) / 100;
  } else if (posHits > 0) {
    sentiment = 'positive';
    sentimentScore = Math.min(1, Math.round((0.55 + Math.min(0.4, posHits * 0.15)) * 100) / 100);
  } else if (negHits > 0) {
    sentiment = 'negative';
    sentimentScore = -Math.min(1, Math.round((0.55 + Math.min(0.4, negHits * 0.15)) * 100) / 100);
  }

  return {
    mentioned: true,
    recommended,
    matchedAliases,
    sentiment,
    sentimentScore,
    positionRank,
    confidence: 0.985,
    evidenceSpans: evidenceSpans.slice(0, 5),
  };
}
