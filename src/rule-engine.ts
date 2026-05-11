// Rule engine — evaluates approval events against configured rules

import type { ApprovalRule, ApprovalEvent, RuleMatchResult } from './types.js';

export class RuleEngine {
  private rules: ApprovalRule[];

  constructor(rules: ApprovalRule[]) {
    // Sort by priority (lower = higher)
    this.rules = [...rules].sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
  }

  /** Evaluate an approval event against all rules. First match wins. */
  evaluate(event: ApprovalEvent): RuleMatchResult {
    for (const rule of this.rules) {
      if (this.matches(event, rule)) {
        return {
          matched: true,
          rule,
          action: rule.action,
          reason: rule.reason ?? `Matched rule: ${rule.name}`,
        };
      }
    }
    return { matched: false };
  }

  private matches(event: ApprovalEvent, rule: ApprovalRule): boolean {
    const m = rule.match;

    // Match approval type
    if (m.approvalType && event.approvalCode !== m.approvalType) {
      return false;
    }

    // Match title keywords (any match)
    if (m.titleContains && m.titleContains.length > 0) {
      const title = event.approvalName.toLowerCase();
      const hasMatch = m.titleContains.some(kw => title.includes(kw.toLowerCase()));
      if (!hasMatch) return false;
    }

    // Match amount range
    if (m.amountMax !== undefined || m.amountMin !== undefined) {
      const amount = extractAmount(event.formData);
      if (amount === null) return false; // Can't evaluate amount rules
      if (m.amountMin !== undefined && amount < m.amountMin) return false;
      if (m.amountMax !== undefined && amount > m.amountMax) return false;
    }

    // Match applicant
    if (m.applicantIds && m.applicantIds.length > 0) {
      if (!m.applicantIds.includes(event.applicant.id)) return false;
    }

    return true;
  }
}

/** Try to extract a monetary amount from Feishu approval form data */
function extractAmount(formData: Record<string, unknown>): number | null {
  // Common Feishu money field names (Chinese & English)
  const amountKeys = [
    '金额', '金额(元)', '费用金额', '报销金额', '预算金额',
    'amount', 'money', 'totalAmount', 'budget',
    'CurrencyField', 'MoneyField',
    'TextField_金额', 'TextField_amount',
  ];

  for (const key of amountKeys) {
    const val = formData[key];
    if (val !== undefined && val !== null) {
      const num = Number(val);
      if (!isNaN(num)) return num;
    }
  }

  // Search recursively for any number field
  for (const val of Object.values(formData)) {
    if (typeof val === 'object' && val !== null) {
      const found = extractAmount(val as Record<string, unknown>);
      if (found !== null) return found;
    }
  }

  return null;
}
