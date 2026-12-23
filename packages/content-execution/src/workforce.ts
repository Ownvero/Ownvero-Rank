/**
 * Ownvero Automate Specialist Agent & Compact Ownvero Rank Skill Registry.
 * Defines the specialist agents, reusable evidence-led skills, schedules,
 * and strict approval boundaries.
 */

export interface WorkforceAgentDefinition {
  id: string;
  name: string;
  role: string;
  skills: string[];
  defaultScheduleCron: string;
  requiresApprovalForWrites: boolean;
  maxCostCentsPerRun: number;
  status: 'active' | 'paused';
}

export const OWNVERO_RANK_WORKFORCE_AGENTS: readonly WorkforceAgentDefinition[] = [
  {
    id: 'agent_technical_auditor',
    name: 'Technical Crawl & Schema Auditor',
    role: 'Detects indexability, canonical, heading, performance, and JSON-LD defects',
    skills: ['technical-seo-audit', 'structured-data-validation', 'crawler-log-intelligence'],
    defaultScheduleCron: '0 3 * * *',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 50,
    status: 'active',
  },
  {
    id: 'agent_visibility_monitor',
    name: 'Multi-Engine AI Visibility Monitor',
    role: 'Tracks grounded citations, brand mentions, sentiment, and competitor displacement',
    skills: ['ai-visibility-measurement', 'citation-failure-diagnosis', 'competitor-gap-analysis'],
    defaultScheduleCron: '0 6 * * 1,4',
    requiresApprovalForWrites: false,
    maxCostCentsPerRun: 400,
    status: 'active',
  },
  {
    id: 'agent_adaptive_optimizer',
    name: 'Adaptive Content & Experiment Strategist',
    role: 'Selects strategies from Strategy Memory, drafts briefs, simulates retrieval, and queues approvals',
    skills: ['evidence-led-content-brief', 'adaptive-geo-optimization', 'experimentation-protocol'],
    defaultScheduleCron: '0 8 * * 2',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 300,
    status: 'active',
  },
  {
    id: 'agent_commerce_auditor',
    name: 'Agent Commerce Readiness Inspector',
    role: 'Audits product catalogues, Offer schema, quotation flows, and WebMCP/UCP hooks',
    skills: ['agent-commerce-readiness', 'structured-data-validation'],
    defaultScheduleCron: '0 4 * * 0',
    requiresApprovalForWrites: true,
    maxCostCentsPerRun: 25,
    status: 'active',
  },
];
