// LarkFlow — OpenClaw plugin for Feishu approval workflow automation
// v0.2: Full pipeline — webhook → rule engine → AI decision → Feishu API action

import { definePluginEntry } from 'openclaw/plugin-sdk/plugin-entry';
import { RuleEngine } from './rule-engine.js';
import { AiDecider } from './ai-decider.js';
import { FeishuClient } from './feishu-client.js';
import { ApprovalWebhookHandler } from './webhook-handler.js';
import type { LarkFlowConfig, ApprovalEvent } from './types.js';

export default definePluginEntry({
  id: 'larkflow',
  name: 'LarkFlow',
  description: 'Feishu approval workflow automation — auto-approve, AI-decide, notify',

  register(api: any) {
    let config: LarkFlowConfig | null = null;
    let feishuClient: FeishuClient | null = null;
    let webhookHandler: ApprovalWebhookHandler | null = null;

    api.onReady(() => {
      const rawConfig = api.config as Record<string, unknown>;
      config = {
        feishuChatId: rawConfig.feishuChatId as string,
        approvalWebhook: rawConfig.approvalWebhook as string,
        rules: (rawConfig.rules as any[]) ?? [],
        aiDecidePrompt: rawConfig.aiDecidePrompt as string,
        notifyOnAction: rawConfig.notifyOnAction !== false,
      };

      // Initialize Feishu API client (needs app_id + app_secret from config)
      const appId = rawConfig.feishuAppId as string;
      const appSecret = rawConfig.feishuAppSecret as string;
      if (appId && appSecret) {
        feishuClient = new FeishuClient(appId, appSecret);
      }

      // Initialize webhook handler
      webhookHandler = new ApprovalWebhookHandler({
        rules: config.rules,
        aiDecidePrompt: config.aiDecidePrompt,
        feishuClient: feishuClient ?? undefined,
        feishuChatId: config.feishuChatId,
        notifyOnAction: config.notifyOnAction,
      });

      console.log(`[LarkFlow] ✅ Loaded with ${config.rules.length} rules`);
      if (!feishuClient) console.warn('[LarkFlow] ⚠️ feishuAppId/feishuAppSecret not set — API actions disabled');
    });

    // ── Register: Processing tool ──
    api.registerTool({
      name: 'larkflow_process',
      description: 'Process a Feishu approval through LarkFlow rules + AI',
      parameters: {
        type: 'object',
        properties: {
          instanceCode: { type: 'string', description: 'Approval instance code' },
          approvalName: { type: 'string', description: 'Approval title' },
          approvalCode: { type: 'string', description: 'Approval type code' },
          status: { type: 'string', description: 'Current status' },
          applicantId: { type: 'string', description: 'Applicant open_id' },
          applicantName: { type: 'string', description: 'Applicant name' },
          formData: { type: 'object', description: 'Form data key-value pairs', additionalProperties: true },
        },
        required: ['instanceCode', 'approvalName'],
      },
      handler: async (params: Record<string, unknown>) => {
        if (!webhookHandler) return { error: 'LarkFlow not initialized' };

        return webhookHandler.handleEvent({
          instance_code: params.instanceCode as string,
          approval_name: params.approvalName as string,
          approval_code: params.approvalCode as string,
          status: (params.status as string) ?? 'PENDING',
          applicant: {
            open_id: params.applicantId as string,
            user_name: params.applicantName as string,
          },
          form_data: params.formData as Record<string, unknown>,
        });
      },
    });

    // ── Register: Status tool ──
    api.registerTool({
      name: 'larkflow_status',
      description: 'Check LarkFlow status, rules, and actions',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => ({
        status: 'running',
        rulesCount: config?.rules?.length ?? 0,
        feishuClient: feishuClient ? 'connected' : 'not configured',
        feishuChatId: config?.feishuChatId ?? '(not set)',
        notifyOnAction: config?.notifyOnAction ?? true,
      }),
    });

    // ── Register: Poll pending approvals ──
    api.registerTool({
      name: 'larkflow_poll',
      description: 'Poll and process pending Feishu approvals via LarkFlow rules',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => {
        if (!feishuClient || !webhookHandler) {
          return { error: 'FeishuClient not configured — set feishuAppId + feishuAppSecret' };
        }

        const results: Array<{ instanceCode: string; approvalName: string; action: string }> = [];

        try {
          // Fetch pending instances (last 24h)
          const now = Math.floor(Date.now() / 1000);
          const list = await feishuClient.listInstances({
            page_size: 50,
            start_time: now - 86400,
            status: 'PENDING',
          });

          for (const inst of list.instances) {
            const detail = await feishuClient.getInstanceDetail(inst.instance_code);
            const result = await webhookHandler.handleEvent({
              instance_code: detail.approvalCode,
              approval_name: detail.approvalName,
              approval_code: detail.approvalCode,
              status: detail.status,
              applicant: { open_id: detail.applicant.id, user_name: detail.applicant.name },
              form_data: detail.formData,
            });
            results.push({
              instanceCode: result.instanceCode,
              approvalName: detail.approvalName,
              action: result.action,
            });
          }

          return {
            processed: results.length,
            results,
          };
        } catch (err) {
          return { error: `Poll failed: ${err instanceof Error ? err.message : String(err)}` };
        }
      },
    });

    // ── Hook: Detect approval messages from Feishu channel ──
    api.registerHook({
      event: 'message:received',
      handler: async (payload: Record<string, unknown>) => {
        if (!webhookHandler) return;
        const msg = payload as { channel?: string; text?: string };
        if (msg.channel !== 'feishu') return;

        const text = msg.text ?? '';
        const approvalKeywords = ['审批', '申请', 'approval', 'approve', 'pending_approval'];

        if (!approvalKeywords.some(kw => text.includes(kw))) return;

        console.log('[LarkFlow] Detected approval-related message on Feishu');
        // Parse and extract basic info from message text
        await webhookHandler.handleEvent({
          approval_name: text.slice(0, 100),
          instance_code: `msg_${Date.now()}`,
          status: 'PENDING',
          applicant: { open_id: 'unknown', user_name: 'Unknown' },
        });
      },
    });

    // ── Hook: Gateway startup check ──
    api.registerHook({
      event: 'gateway:startup',
      handler: async () => {
        console.log('[LarkFlow] ✅ Plugin active');
        if (!config?.feishuChatId) console.warn('[LarkFlow] ⚠️ feishuChatId not set');
        if (!config?.rules?.length) console.warn('[LarkFlow] ⚠️ No rules configured');
        if (!feishuClient) console.warn('[LarkFlow] ⚠️ Feishu API client not configured — add feishuAppId + feishuAppSecret');
      },
    });
  },
});
