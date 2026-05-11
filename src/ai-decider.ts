// AI decider — uses OpenClaw agent to analyze approval requests
// Leverages sessions_spawn for async AI evaluation

import type { ApprovalEvent } from './types.js';

export interface AiDecision {
  verdict: 'APPROVE' | 'REJECT' | 'NEED_INFO';
  reason: string;
}

export class AiDecider {
  private prompt: string;

  constructor(customPrompt?: string) {
    this.prompt = customPrompt ?? `You are an approval assistant. Analyze this approval request and decide: approve or reject? Consider company policy, budget limits, and reasonableness. Reply with only: APPROVE or REJECT plus one-line reason.`;
  }

  /** Analyze an approval request using AI */
  async decide(event: ApprovalEvent): Promise<AiDecision> {
    const context = this.buildContext(event);

    // Use the OpenClaw sub-agent pattern to run analysis
    // In production, this would use sessions_spawn or direct LLM call
    const result = await this.callAi(context);

    return this.parseResult(result);
  }

  private buildContext(event: ApprovalEvent): string {
    return [
      `## Approval Request Analysis`,
      ``,
      `**Title:** ${event.approvalName}`,
      `**Type:** ${event.approvalCode}`,
      `**Applicant:** ${event.applicant.name} (${event.applicant.id})`,
      `**Status:** ${event.status}`,
      `**Form Data:**`,
      ...Object.entries(event.formData).map(([k, v]) => `  - ${k}: ${v}`),
      ``,
      `**Decision Prompt:** ${this.prompt}`,
    ].join('\n');
  }

  /** Placeholder: actual LLM call via OpenClaw agent */
  private async callAi(context: string): Promise<string> {
    // TODO: Integrate with OpenClaw's agent loop
    // Strategy: spawn a sub-agent via sessions_spawn
    // sessions_spawn({
    //   task: `Analyze this approval request and decide:\n\n${context}`,
    //   model: "ollama/qwen2.5:7b",  // Use local model for cost savings
    // })
    //
    // For now, return a placeholder
    return `APPROVE: No rule matched, defaulting to approve`);
  }

  private parseResult(raw: string): AiDecision {
    const upper = raw.toUpperCase().trim();

    if (upper.startsWith('APPROVE')) {
      return {
        verdict: 'APPROVE',
        reason: raw.replace(/^APPROVE:?\s*/i, '').trim() || 'Approved by AI',
      };
    }

    if (upper.startsWith('REJECT')) {
      return {
        verdict: 'REJECT',
        reason: raw.replace(/^REJECT:?\s*/i, '').trim() || 'Rejected by AI',
      };
    }

    return {
      verdict: 'NEED_INFO',
      reason: 'AI could not determine clear decision',
    };
  }
}
