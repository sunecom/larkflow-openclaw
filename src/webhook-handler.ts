// Webhook handler for Feishu approval events
// Designed to run inside OpenClaw's webhooks plugin or as a standalone HTTP handler

import type { ApprovalEvent, RuleMatchResult, ActionResult } from './types.js';
import { RuleEngine } from './rule-engine.js';
import { AiDecider } from './ai-decider.js';
import type { FeishuClient } from './feishu-client.js';

export interface ApprovalWebhookPayload {
  /** Feishu event type */
  type?: string;
  /** Approval instance code */
  instance_code?: string;
  /** Approval code */
  approval_code?: string;
  /** Approval name */
  approval_name?: string;
  /** Event status */
  status?: string;
  /** Applicant info */
  applicant?: {
    open_id?: string;
    user_name?: string;
  };
  /** Form data */
  form_data?: string | Record<string, unknown>;
  /** Raw event body (passthrough) */
  [key: string]: unknown;
}

export class ApprovalWebhookHandler {
  private ruleEngine: RuleEngine;
  private aiDecider: AiDecider;
  private feishuClient?: FeishuClient;
  private feishuChatId: string;
  private notifyOnAction: boolean;

  constructor(opts: {
    rules: import('./types.js').ApprovalRule[];
    aiDecidePrompt?: string;
    feishuClient?: FeishuClient;
    feishuChatId: string;
    notifyOnAction?: boolean;
  }) {
    this.ruleEngine = new RuleEngine(opts.rules);
    this.aiDecider = new AiDecider(opts.aiDecidePrompt);
    this.feishuClient = opts.feishuClient;
    this.feishuChatId = opts.feishuChatId;
    this.notifyOnAction = opts.notifyOnAction ?? true;
  }

  /** Main entry point: process an incoming approval webhook event */
  async handleEvent(payload: ApprovalWebhookPayload): Promise<ActionResult> {
    // Parse the event into a standard ApprovalEvent
    const event = this.parseEvent(payload);
    if (!event) {
      return {
        success: false,
        action: 'parse_error',
        instanceCode: payload.instance_code ?? 'unknown',
        message: '❌ Failed to parse approval event payload',
      };
    }

    console.log(`[LarkFlow] Processing: ${event.approvalName} (${event.instanceCode})`);

    // Step 1: Try rule engine
    const match = this.ruleEngine.evaluate(event);
    if (match.matched) {
      const result = await this.executeAction(match, event);
      return result;
    }

    // Step 2: Try AI decision
    if (this.feishuClient) {
      try {
        const aiResult = await this.aiDecider.decide(event);
        if (aiResult.verdict === 'APPROVE' || aiResult.verdict === 'REJECT') {
          const action = aiResult.verdict === 'APPROVE' ? 'auto_approve' : 'auto_reject';
          const result = await this.executeAction(
            { matched: true, action, reason: `🤖 AI: ${aiResult.reason}` },
            event,
          );
          return result;
        }
      } catch (err) {
        console.error('[LarkFlow] AI decision failed:', err);
      }
    }

    // Step 3: Fallback — notify only
    const message = `📋 需要人工审批: **${event.approvalName}**\n申请人: ${event.applicant.name}\n无规则匹配，AI 无法决策`;
    await this.notify(message);

    return {
      success: true,
      action: 'notify_only',
      instanceCode: event.instanceCode,
      message,
    };
  }

  /** Try to parse incoming webhook payload into a standard ApprovalEvent */
  private parseEvent(payload: ApprovalWebhookPayload): ApprovalEvent | null {
    try {
      // Try Feishu approval instance event format
      const instanceCode = payload.instance_code ?? (payload as Record<string, string>).object?.instance_code;
      const approvalName = payload.approval_name ?? (payload as Record<string, string>).object?.approval_name ?? 'Unknown';
      const approvalCode = payload.approval_code ?? (payload as Record<string, string>).object?.approval_code ?? '';

      // Parse form data
      let formData: Record<string, unknown> = {};
      if (typeof payload.form_data === 'string') {
        try { formData = JSON.parse(payload.form_data); } catch { formData = {}; }
      } else if (typeof payload.form_data === 'object') {
        formData = payload.form_data as Record<string, unknown>;
      }

      return {
        type: 'approval_update',
        approvalCode,
        approvalName,
        instanceCode: instanceCode ?? `inst_${Date.now()}`,
        status: payload.status ?? 'PENDING',
        applicant: {
          id: payload.applicant?.open_id ?? 'unknown',
          name: payload.applicant?.user_name ?? 'Unknown',
        },
        formData,
        timeline: new Date().toISOString(),
      };
    } catch (err) {
      console.error('[LarkFlow] Parse error:', err);
      return null;
    }
  }

  /** Execute a matched action (approve, reject, forward, notify) */
  private async executeAction(match: RuleMatchResult, event: ApprovalEvent): Promise<ActionResult> {
    const { action, reason } = match;

    switch (action) {
      case 'auto_approve': {
        const success = this.feishuClient
          ? await this.feishuClient.approve(event.instanceCode, reason ?? 'LarkFlow: Auto-approved')
          : true;
        const message = `✅ 自动通过: **${event.approvalName}**\n申请人: ${event.applicant.name}\n理由: ${reason}`;
        if (success && this.notifyOnAction) await this.notify(message);
        return { success, action: 'auto_approve', instanceCode: event.instanceCode, message };
      }

      case 'auto_reject': {
        const success = this.feishuClient
          ? await this.feishuClient.reject(event.instanceCode, reason ?? 'LarkFlow: Auto-rejected')
          : true;
        const message = `❌ 自动拒绝: **${event.approvalName}**\n申请人: ${event.applicant.name}\n理由: ${reason}`;
        if (success && this.notifyOnAction) await this.notify(message);
        return { success, action: 'auto_reject', instanceCode: event.instanceCode, message };
      }

      case 'notify_only': {
        const message = `📋 审批待处理: **${event.approvalName}**\n申请人: ${event.applicant.name}\n${reason ?? ''}`;
        await this.notify(message);
        return { success: true, action: 'notify_only', instanceCode: event.instanceCode, message };
      }

      case 'forward': {
        const message = `🔄 已转发审批: **${event.approvalName}**\n申请人: ${event.applicant.name}\n-> 转给: ${match.rule?.forwardTo ?? '未知'}`;
        await this.notify(message);
        return { success: true, action: 'forward', instanceCode: event.instanceCode, message };
      }

      default:
        return {
          success: false,
          action: 'unknown',
          instanceCode: event.instanceCode,
          message: `⚠️ Unknown action: ${action}`,
        };
    }
  }

  /** Send notification to configured Feishu chat */
  private async notify(message: string): Promise<void> {
    if (!this.notifyOnAction || !this.feishuClient) return;
    try {
      await this.feishuClient.sendMessage(this.feishuChatId, message);
    } catch (err) {
      console.error('[LarkFlow] Notification failed:', err);
    }
  }
}
