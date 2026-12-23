import type { EngineId } from '@ownvero-rank/contracts';

interface SavedResponse {
  modelVersion?: string;
  model?: string;
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    groundingMetadata?: {
      groundingSupports?: Array<{ groundingChunkIndices?: number[]; segment?: { partIndex?: number } }>;
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
    };
  }>;
  choices?: Array<{ message?: { content?: string } }>;
  citations?: string[];
  output?: Array<{ type?: string; content?: Array<{
    type?: string; text?: string; annotations?: Array<{ type?: string; url?: string; title?: string }>;
  }> }>;
}

/** Extract answer text and explicit references only. A saved API response is an import. */
export function recordedAnswer(engine: EngineId, json: string) {
  const data = JSON.parse(json) as SavedResponse;
  const citations: Array<{ url: string; title?: string }> = [];
  const lines: string[] = [];
  if (engine === 'gemini') {
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const metadata = candidate?.groundingMetadata;
    for (const part of parts) {
      if (!part.thought && typeof part.text === 'string') lines.push(part.text);
    }
    for (const support of metadata?.groundingSupports ?? []) {
      const part = parts[support.segment?.partIndex ?? 0];
      if (!part?.text || part.thought) continue;
      for (const index of support.groundingChunkIndices ?? []) {
        if (!Number.isInteger(index) || index < 0) continue;
        const web = metadata?.groundingChunks?.[index]?.web;
        if (typeof web?.uri === 'string') citations.push({ url: web.uri, title: web.title });
      }
    }
  } else if ((engine === 'perplexity' || engine === 'grok') && Array.isArray(data.output)) {
    for (const item of data.output) {
      if (item.type !== 'message') continue;
      for (const part of item.content ?? []) {
        if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
        lines.push(part.text);
        for (const a of part.annotations ?? []) {
          if (a.type === 'url_citation' && typeof a.url === 'string') citations.push({ url: a.url, title: a.title });
        }
      }
    }
  } else if (engine === 'perplexity' || engine === 'grok') {
    const answer = data.choices?.[0]?.message?.content;
    if (typeof answer === 'string') lines.push(answer);
    if (Array.isArray(data.citations)) {
      for (const url of data.citations) if (typeof url === 'string') citations.push({ url });
    }
  }
  const text = lines.join('\n').trim();
  if (!text) throw new Error('No supported answer found in the saved response.');
  return { text, citations, model: engine === 'gemini' ? data.modelVersion : data.model };
}
