/** Pure parsers for V2.1 panel text inputs. Kept free of UI imports so they are unit-testable. */
/** Parses "competitor.com: a.com, b.com" lines into the link-intersect request body. */
export function parseCompetitorLines(text: string) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [comp, rest = ''] = line.replace(/^https?:\/\//i, '').split(':');
      return {
        competitorDomain: (comp ?? '').trim(),
        referringDomains: rest.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean).map((domain) => ({ domain })),
      };
    })
    .filter((c) => c.competitorDomain && c.referringDomains.length);
}

/** Parses "name | css|xpath|regex | selector" lines into extraction rules. */
export function parseExtractionRules(text: string) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', kind = 'css', ...rest] = line.split('|').map((x) => x.trim());
      return { name, kind: (['css', 'xpath', 'regex'].includes(kind) ? kind : 'css') as 'css' | 'xpath' | 'regex', selector: rest.join('|') };
    })
    .filter((r) => r.name && r.selector)
    .slice(0, 20);
}

/** Parses "url | topic, topic | question?" lines into competitor coverage inputs. */
export function parseCoverageLines(text: string) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [url = '', topics = '', questions = ''] = line.split('|').map((x) => x.trim());
      return {
        url,
        selected: true,
        topics: topics.split(',').map((t) => t.trim()).filter(Boolean),
        questions: questions.split(';').map((q) => q.trim()).filter(Boolean),
      };
    })
    .filter((c) => c.url && c.topics.length);
}

/**
 * Parses CSV text "day,dimension,metric…" (header row required) into daily rows. Rows with an invalid
 * day, an empty dimension or a non-numeric metric are rejected and counted, never coerced; an empty
 * metric cell stays null (not observed), it is not turned into zero.
 */
export function parseDailyCsv(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const [header, ...rest] = lines;
  const rows: Array<{ day: string; dimensionLabel: string; metrics: Record<string, number | null> }> = [];
  let rejected = 0;
  if (!header) return { rows, rejected };
  const cols = header.split(',').map((c) => c.trim());
  for (const line of rest) {
    const cells = line.split(',').map((c) => c.trim());
    const day = cells[0] ?? '';
    const dimensionLabel = cells[1] ?? '';
    const metrics: Record<string, number | null> = {};
    let ok = /^\d{4}-\d{2}-\d{2}$/.test(day) && dimensionLabel.length > 0 && cols.length > 2;
    cols.slice(2).forEach((c, i) => {
      const v = cells[i + 2];
      if (v === undefined || v === '') metrics[c] = null;
      else if (Number.isFinite(Number(v))) metrics[c] = Number(v);
      else ok = false;
    });
    if (ok) rows.push({ day, dimensionLabel, metrics });
    else rejected += 1;
  }
  return { rows, rejected };
}
