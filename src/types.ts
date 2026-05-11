// LarkFlow types

export interface ApprovalRule {
  name: string;
  priority?: number;
  match: {
    approvalType?: string;
    titleContains?: string[];
    amountMax?: number;
    amountMin?: number;
    applicantIds?: string[];
  };
  action: 'auto_approve' | 'auto_reject' | 'ai_decide' | 'notify_only' | 'forward';
  forwardTo?: string;
  reason?: string;
}

export interface LarkFlowConfig {
  approvalWebhook?: string;
  feishuChatId: string;
  rules: ApprovalRule[];
  aiDecidePrompt?: string;
  notifyOnAction?: boolean;
}

export interface ApprovalEvent {
  type: 'approval_update';
  approvalCode: string;
  approvalName: string;
  instanceCode: string;
  status: string;
  applicant: {
    id: string;
    name: string;
  };
  formData: Record<string, unknown>;
  timeline: string;
}

export interface RuleMatchResult {
  matched: boolean;
  rule?: ApprovalRule;
  action?: ApprovalRule['action'];
  reason?: string;
}

export interface ActionResult {
  success: boolean;
  action: string;
  instanceCode: string;
  message: string;
}
