/**
 * Proprietary Ownvero Rank Search Knowledge Graph.
 * Connects businesses, products, competitors, pages, queries, buyer questions,
 * topics, citation sources, interventions, and commercial outcomes.
 */

export type GraphNodeType =
  | 'business'
  | 'product'
  | 'competitor'
  | 'page'
  | 'query'
  | 'buyer_question'
  | 'topic'
  | 'citation_source'
  | 'intervention'
  | 'commercial_outcome';

export type GraphEdgeRelation =
  | 'owns'
  | 'competes_with'
  | 'targets'
  | 'ranks_for'
  | 'cited_by'
  | 'displaced_by'
  | 'belongs_to_topic'
  | 'optimises'
  | 'generated_revenue'
  | 'answers';

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  metadata?: Record<string, unknown>;
}

export interface GraphEdge {
  from: string;
  to: string;
  relation: GraphEdgeRelation;
  weight: number;
  provenance?: string;
}

export interface KnowledgeGraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    byType: Record<string, number>;
  };
}

export class SearchKnowledgeGraph {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly edges: GraphEdge[] = [];

  upsertNode(node: GraphNode): void {
    this.nodes.set(node.id, node);
  }

  addEdge(edge: GraphEdge): void {
    if (!this.nodes.has(edge.from) || !this.nodes.has(edge.to)) {
      return;
    }
    const exists = this.edges.find(
      (e) => e.from === edge.from && e.to === edge.to && e.relation === edge.relation,
    );
    if (exists) {
      exists.weight = Math.max(exists.weight, edge.weight);
      return;
    }
    this.edges.push(edge);
  }

  getNode(id: string): GraphNode | undefined {
    return this.nodes.get(id);
  }

  neighbors(nodeId: string, relation?: GraphEdgeRelation): Array<{ edge: GraphEdge; node: GraphNode }> {
    return this.edges
      .filter((e) => e.from === nodeId && (!relation || e.relation === relation))
      .map((edge) => ({ edge, node: this.nodes.get(edge.to)! }))
      .filter((x) => Boolean(x.node));
  }

  /**
   * Finds shortest weighted impact path between two entities (e.g., query -> intervention -> commercial_outcome).
   */
  findPath(startId: string, goalId: string, maxDepth = 5): GraphNode[] {
    if (!this.nodes.has(startId) || !this.nodes.has(goalId)) return [];
    const queue: Array<{ id: string; path: string[] }> = [{ id: startId, path: [startId] }];
    const visited = new Set<string>([startId]);

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.id === goalId) {
        return current.path.map((id) => this.nodes.get(id)!);
      }
      if (current.path.length > maxDepth) continue;
      for (const edge of this.edges) {
        const nextId = edge.from === current.id ? edge.to : edge.to === current.id ? edge.from : null;
        if (nextId && !visited.has(nextId)) {
          visited.add(nextId);
          queue.push({ id: nextId, path: [...current.path, nextId] });
        }
      }
    }
    return [];
  }

  /**
   * Discovers queries where competitors or third-party sources are cited, while brand pages lack citations.
   */
  findCitationGapQueries(): Array<{ query: string; displacingSources: string[] }> {
    const gaps: Array<{ query: string; displacingSources: string[] }> = [];
    for (const node of this.nodes.values()) {
      if (node.type !== 'query' && node.type !== 'buyer_question') continue;
      const cited = this.neighbors(node.id, 'cited_by');
      const displaced = this.neighbors(node.id, 'displaced_by');
      if (cited.length === 0 && displaced.length > 0) {
        gaps.push({
          query: node.label,
          displacingSources: displaced.map((d) => d.node.label),
        });
      }
    }
    return gaps;
  }

  toSnapshot(): KnowledgeGraphSnapshot {
    const nodeList = Array.from(this.nodes.values());
    const byType: Record<string, number> = {};
    for (const n of nodeList) {
      byType[n.type] = (byType[n.type] ?? 0) + 1;
    }
    return {
      nodes: nodeList,
      edges: [...this.edges],
      stats: {
        nodeCount: nodeList.length,
        edgeCount: this.edges.length,
        byType,
      },
    };
  }
}

export function buildProjectKnowledgeGraph(input: {
  project: { id: string; name: string; primaryDomain: string; competitors: Array<{ name: string; domain: string }> };
  keywords: ReadonlyArray<{ id: string; term: string; cluster: string; targetUrl: string | null; monthlyVolume: number | null }>;
  observations: ReadonlyArray<{
    query: string;
    engine: string;
    cited: boolean;
    citations: ReadonlyArray<{ normalizedDomain: string; belongsToBrand: boolean; belongsToCompetitor: string | null }>;
  }>;
  revenueEvents: ReadonlyArray<{ id: string; landingUrl: string; sourceChannel: string; valueCents: number }>;
}): KnowledgeGraphSnapshot {
  const g = new SearchKnowledgeGraph();
  const bizId = `biz:${input.project.id}`;
  g.upsertNode({ id: bizId, type: 'business', label: input.project.name, metadata: { domain: input.project.primaryDomain } });

  for (const comp of input.project.competitors) {
    const cid = `comp:${comp.domain}`;
    g.upsertNode({ id: cid, type: 'competitor', label: comp.name, metadata: { domain: comp.domain } });
    g.addEdge({ from: bizId, to: cid, relation: 'competes_with', weight: 1 });
  }

  for (const kw of input.keywords) {
    const qid = `query:${kw.term.toLowerCase()}`;
    const tid = `topic:${kw.cluster.toLowerCase()}`;
    g.upsertNode({ id: qid, type: 'query', label: kw.term, metadata: { volume: kw.monthlyVolume } });
    g.upsertNode({ id: tid, type: 'topic', label: kw.cluster });
    g.addEdge({ from: qid, to: tid, relation: 'belongs_to_topic', weight: 1 });
    if (kw.targetUrl) {
      const pid = `page:${kw.targetUrl}`;
      g.upsertNode({ id: pid, type: 'page', label: kw.targetUrl });
      g.addEdge({ from: bizId, to: pid, relation: 'owns', weight: 1 });
      g.addEdge({ from: pid, to: qid, relation: 'targets', weight: 1 });
    }
  }

  for (const obs of input.observations) {
    const qid = `query:${obs.query.toLowerCase()}`;
    if (!g.getNode(qid)) {
      g.upsertNode({ id: qid, type: 'buyer_question', label: obs.query });
    }
    for (const c of obs.citations) {
      const sid = `src:${c.normalizedDomain}`;
      g.upsertNode({ id: sid, type: 'citation_source', label: c.normalizedDomain });
      if (c.belongsToBrand) {
        g.addEdge({ from: qid, to: sid, relation: 'cited_by', weight: 1, provenance: obs.engine });
      } else {
        g.addEdge({ from: qid, to: sid, relation: 'displaced_by', weight: 1, provenance: obs.engine });
      }
    }
  }

  for (const rev of input.revenueEvents) {
    const pid = `page:${rev.landingUrl}`;
    const rid = `rev:${rev.id}`;
    g.upsertNode({ id: pid, type: 'page', label: rev.landingUrl });
    g.upsertNode({
      id: rid,
      type: 'commercial_outcome',
      label: `${rev.sourceChannel} (£${(rev.valueCents / 100).toFixed(0)})`,
      metadata: { valueCents: rev.valueCents, channel: rev.sourceChannel },
    });
    g.addEdge({ from: pid, to: rid, relation: 'generated_revenue', weight: rev.valueCents / 100 });
  }

  return g.toSnapshot();
}
