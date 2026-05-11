import { describe, it, expect } from 'vitest';
import { RuleEngine } from '../src/rule-engine.js';
import type { ApprovalEvent, ApprovalRule } from '../src/types.js';

describe('RuleEngine', () => {
  const rules: ApprovalRule[] = [
    {
      name: '小额报销自动通过',
      priority: 1,
      match: { titleContains: ['报销'], amountMax: 5000 },
      action: 'auto_approve',
      reason: '报销≤¥5000秒批',
    },
    {
      name: '采购AI审核',
      priority: 2,
      match: { titleContains: ['采购'], amountMin: 10000 },
      action: 'ai_decide',
    },
    {
      name: '兜底通知',
      priority: 999,
      match: {},
      action: 'notify_only',
    },
  ];

  const engine = new RuleEngine(rules);

  it('should match expense report within amount', () => {
    const event: ApprovalEvent = {
      type: 'approval_update',
      approvalCode: 'expense_report',
      approvalName: '张三的报销申请',
      instanceCode: 'inst_001',
      status: 'pending',
      applicant: { id: 'ou_001', name: '张三' },
      formData: { 金额: 3000 },
      timeline: '2026-05-11',
    };
    const result = engine.evaluate(event);
    expect(result.matched).toBe(true);
    expect(result.action).toBe('auto_approve');
    expect(result.rule?.name).toBe('小额报销自动通过');
  });

  it('should not match expense over limit', () => {
    const event: ApprovalEvent = {
      type: 'approval_update',
      approvalCode: 'expense_report',
      approvalName: '张三的报销申请',
      instanceCode: 'inst_002',
      status: 'pending',
      applicant: { id: 'ou_001', name: '张三' },
      formData: { 金额: 10000 },
      timeline: '2026-05-11',
    };
    const result = engine.evaluate(event);
    // Should skip first rule (over limit), match fallback
    expect(result.matched).toBe(true);
    expect(result.rule?.name).toBe('兜底通知');
  });

  it('should match procurement high amount', () => {
    const event: ApprovalEvent = {
      type: 'approval_update',
      approvalCode: 'purchase',
      approvalName: '服务器采购申请',
      instanceCode: 'inst_003',
      status: 'pending',
      applicant: { id: 'ou_002', name: '李四' },
      formData: { totalAmount: 50000 },
      timeline: '2026-05-11',
    };
    const result = engine.evaluate(event);
    expect(result.matched).toBe(true);
    expect(result.action).toBe('ai_decide');
    expect(result.rule?.name).toBe('采购AI审核');
  });

  it('should return no match for empty rules', () => {
    const empty = new RuleEngine([]);
    const event: ApprovalEvent = {
      type: 'approval_update',
      approvalCode: 'test',
      approvalName: '测试',
      instanceCode: 'inst_004',
      status: 'pending',
      applicant: { id: 'ou_003', name: '王五' },
      formData: {},
      timeline: '2026-05-11',
    };
    const result = empty.evaluate(event);
    expect(result.matched).toBe(false);
  });
});
