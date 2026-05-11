// LarkFlow — OpenClaw plugin for Feishu approval workflow automation
// Entry point: registers hooks and agent tools

import type { PluginApi } from 'openclaw/plugin-sdk/core';
import { definePluginEntry } from 'openclaw/plugin-sdk/plugin-entry';
import { RuleEngine } from './rule-engine.js';
import { AiDecider } from './ai-decider.js';
import type { LarkFlowConfig, ApprovalEvent, ActionResult } from './types.js';

export default definePluginEntry({
  id: 'larkflow',
  name: 'LarkFlow',
  description: 'Feishu approval workflow automation — auto-approve, AI-decide, notify',

  register(api: PluginApi) {
    let config: LarkFlowConfig | null = null;
    let ruleEngine: RuleEngine | null = null;
    let aiDecider: AiDecider | null = null;

    // Load config on startup
    api.onReady(() => {
      config = api.config as LarkFlowConfig;
      if (config?.rules?.length) {
        ruleEngine = new RuleEngine(config.rules);
      }
      aiDecider = new AiDecider(config?.aiDecidePrompt);
      console.log('[LarkFlow] Loaded with', config?.rules?.length ?? 0, 'rules');
    });

    // --- Register agent tools ---

    api.registerTool({
      name: 'larkflow_approval_status',
      description: 'Check LarkFlow plugin status and active rules',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      handler: async () => {
        return {
          status: 'running',
          rulesCount: config?.rules?.length ?? 0,
          feishuChatId: config?.feishuChatId ?? '(not set)',
          notifyOnAction: config?.notifyOnAction ?? true,
        };
      },
    });

    api.registerTool({
      name: 'larkflow_process_approval',
      description: 'Process a Feishu approval event through LarkFlow rules',
      parameters: {
        type: 'object',
        properties: {
          approvalCode: { type: 'string', description: 'Feishu approval type code' },
          approvalName: { type: 'string', description: 'Approval title' },
          instanceCode: { type: 'string', description: 'Approval instance code' },
          status: { type: 'string', description: 'Current status' },
          applicantId: { type: 'string', description: 'Applicant open_id' },
          applicantName: { type: 'string', description: 'Applicant name' },
          formData: {
            type: 'object',
            description: 'Approval form data as key-value pairs',
            additionalProperties: true,
          },
        },
        required: ['approvalCode', 'approvalName', 'instanceCode', 'status', 'applicantId'],
      },
      handler: async (params: Record<string, unknown>) => {
        const event: ApprovalEvent = {
          type: 'approval_update',
          approvalCode: params.approvalCode as string,
          approvalName: params.approvalName as string,
          instanceCode: params.instanceCode as string,
          status: params.status as string,
          applicant: {
            id: params.applicantId as string,
            name: (params.applicantName as string) ?? 'Unknown',
          },
          formData: (params.formData as Record<string, unknown>) ?? {},
          timeline: new Date().toISOString(),
        };

        // Step 1: Try rule-based matching
        let result: ActionResult;

        if (ruleEngine) {
          const match = ruleEngine.evaluate(event);
          if (match.matched) {
            result = {
              success: true,
              action: match.action!,
              instanceCode: event.instanceCode,
              message: `✅ Rule "${match.rule!.name}" → ${match.action}: ${match.reason}`,
            };
            return result;
          }
        }

        // Step 2: No rule matched — try AI decision
        if (aiDecider) {
          const aiResult = await aiDecider.decide(event);
          if (aiResult.verdict === 'APPROVE' || aiResult.verdict === 'REJECT') {
            result = {
              success: true,
              action: aiResult.verdict === 'APPROVE' ? 'auto_approve' : 'auto_reject',
              instanceCode: event.instanceCode,
              message: `🤖 AI → ${aiResult.verdict}: ${aiResult.reason}`,
            };
            return result;
          }
        }

        // Step 3: Fallback — notify only
        return {
          success: true,
          action: 'notify_only',
          instanceCode: event.instanceCode,
          message: `📋 Manual review needed: ${event.approvalName} by ${event.applicant.name}`,
        };
      },
    });

    // --- Hook: Intercept Feishu approval messages ---
    api.registerHook({
      event: 'message:received',
      handler: async (payload: Record<string, unknown>) => {
        // Only process if it's a Feishu approval event
        const msg = payload as { channel?: string; text?: string; metadata?: Record<string, unknown> };
        if (msg.channel !== 'feishu') return;

        const text = msg.text ?? '';
        if (!text.includes('审批') && !text.includes('approval') && !text.includes('approve')) return;

        // Check if this looks like an approval notification
        // TODO: Parse Feishu message card for structured approval data
        console.log('[LarkFlow] Feishu approval message detected:', text.slice(0, 200));
      },
    });

    // --- Hook: Run on gateway startup to check config ---
    api.registerHook({
      event: 'gateway:startup',
      handler: async () => {
        console.log('[LarkFlow] ✅ Plugin active');
        if (!config?.feishuChatId) {
          console.warn('[LarkFlow] ⚠️ feishuChatId not configured — notifications disabled');
        }
        if (!config?.rules?.length) {
          console.warn('[LarkFlow] ⚠️ No approval rules configured — falls back to AI or notify-only');
        }
      },
    });
  },
});
