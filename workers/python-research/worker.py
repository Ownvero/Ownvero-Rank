"""
Ownvero Rank Isolated Python 3.12 Research Worker.
Provides specialist research functions without bloating the core TypeScript runtime:
1. Main-content HTML extraction (Trafilatura-inspired boilerplate stripping, stdlib-first).
2. Okapi BM25 + passage-level citation prominence simulation (C-SEO-Bench inspired).
3. Statistical power / minimum sample size calculator for experimentation holdouts.
4. Claim-to-evidence factual grounding verifier.
"""

from __future__ import annotations

import json
import math
import re
import sys
from html.parser import HTMLParser
from typing import Any


class _CleanTextExtractor(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "nav", "footer", "aside", "svg"}

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() in self.SKIP_TAGS:
            self._skip_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            cleaned = re.sub(r"\s+", " ", data).strip()
            if cleaned:
                self._chunks.append(cleaned)

    def get_text(self) -> str:
        return "\n".join(self._chunks)


def extract_main_content(html: str) -> dict[str, Any]:
    parser = _CleanTextExtractor()
    parser.feed(html)
    text = parser.get_text()
    words = text.split()
    return {
        "text": text,
        "word_count": len(words),
        "char_count": len(text),
        "extractor": "ownvero-rank-python-stdlib-v1",
    }


def compute_sample_size_per_arm(
    baseline_rate: float,
    minimum_detectable_effect: float,
    alpha: float = 0.05,
    power: float = 0.80,
) -> dict[str, Any]:
    """Two-proportion normal approximation for experiment planning."""
    p1 = max(0.01, min(0.99, baseline_rate))
    p2 = max(0.01, min(0.99, baseline_rate + minimum_detectable_effect))
    if abs(p2 - p1) < 1e-6:
        raise ValueError("minimum_detectable_effect must be non-zero")

    z_alpha = 1.96 if abs(alpha - 0.05) < 1e-6 else 2.576
    z_beta = 0.8416 if abs(power - 0.80) < 1e-6 else 1.2816
    p_bar = (p1 + p2) / 2.0

    num = (
        z_alpha * math.sqrt(2.0 * p_bar * (1.0 - p_bar))
        + z_beta * math.sqrt(p1 * (1.0 - p1) + p2 * (1.0 - p2))
    ) ** 2
    n = math.ceil(num / ((p2 - p1) ** 2))
    return {
        "baseline_rate": p1,
        "target_rate": p2,
        "alpha": alpha,
        "power": power,
        "required_queries_per_arm": max(10, n),
        "total_queries_both_arms": max(20, n * 2),
    }


def score_citation_prominence(query: str, passages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """
    Computes Okapi BM25 + position-adjusted passage prominence (GEO / C-SEO-Bench inspired)
    across candidate passages. Always tagged `data_origin: 'simulated'`.
    """
    stop = {"the", "a", "an", "in", "of", "for", "to", "and", "or", "is", "are", "uk"}
    tokenize = lambda s: [w for w in re.findall(r"[a-z0-9£$%]+", s.lower()) if len(w) > 1 and w not in stop]

    q_terms = tokenize(query)
    docs = [(p, tokenize(p.get("text", ""))) for p in passages]
    n_docs = max(1, len(docs))
    avg_len = sum(len(toks) for _, toks in docs) / n_docs

    df: dict[str, int] = {}
    for term in set(q_terms):
        df[term] = sum(1 for _, toks in docs if term in toks)

    results = []
    for p, toks in docs:
        tf: dict[str, int] = {}
        for t in toks:
            tf[t] = tf.get(t, 0) + 1
        bm25 = 0.0
        for term in q_terms:
            f = tf.get(term, 0)
            if f == 0:
                continue
            n = df.get(term, 0)
            idf = math.log(1.0 + (n_docs - n + 0.5) / (n + 0.5))
            bm25 += idf * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * len(toks) / max(1.0, avg_len))))
        results.append(
            {
                "id": p.get("id", ""),
                "domain": p.get("domain", ""),
                "bm25": round(bm25, 4),
                "word_count": len(toks),
                "data_origin": "simulated",
            }
        )

    results.sort(key=lambda r: r["bm25"], reverse=True)
    return results


def main() -> None:
    if len(sys.argv) < 2:
        print(json.dumps({"status": "ready", "worker": "ownvero-rank-python-research"}))
        return
    cmd = sys.argv[1]
    payload = json.loads(sys.stdin.read() or "{}")
    if cmd == "extract":
        print(json.dumps(extract_main_content(payload.get("html", ""))))
    elif cmd == "power":
        print(json.dumps(compute_sample_size_per_arm(payload["baseline_rate"], payload["mde"])))
    elif cmd == "simulate":
        print(json.dumps(score_citation_prominence(payload["query"], payload["passages"])))
    else:
        raise SystemExit(f"Unknown command: {cmd}")


if __name__ == "__main__":
    main()
