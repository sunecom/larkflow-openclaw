// Feishu Approval API client
// Uses tenant token from OpenClaw's feishu channel auth

interface FeishuApiResponse<T> {
  code: number;
  msg: string;
  data?: T;
}

interface TenantTokenResponse {
  tenant_access_token: string;
  expire: number;
}

interface ApprovalInstance {
  instance_code: string;
  approval_code: string;
  approval_name: string;
  applicant: { user_id: string; open_id: string; user_name: string };
  form_data: string; // JSON string
  status: string; // PENDING, APPROVED, REJECTED, etc.
  uuuid: string;
  start_time: string;
  form: Array<{ name: string; value: string }>;
}

interface InstanceListParams {
  page_size?: number;
  page_token?: string;
  start_time?: number;
  end_time?: number;
  status?: string;
}

interface InstanceListResult {
  count: number;
  instances: ApprovalInstance[];
  page_token?: string;
  has_more?: boolean;
}

export class FeishuClient {
  private appId: string;
  private appSecret: string;
  private baseUrl = 'https://open.feishu.cn/open-apis';
  private token: string | null = null;
  private tokenExpiresAt = 0;

  constructor(appId: string, appSecret: string) {
    this.appId = appId;
    this.appSecret = appSecret;
  }

  /** Get a valid tenant token */
  async getToken(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt) {
      return this.token;
    }

    const res = await this.post<FeishuApiResponse<TenantTokenResponse>>(
      '/auth/v3/tenant_access_token/internal',
      { app_id: this.appId, app_secret: this.appSecret },
    );

    if (res.code === 0 && res.data) {
      this.token = res.data.tenant_access_token;
      this.tokenExpiresAt = Date.now() + (res.data.expire - 60) * 1000;
      return this.token!;
    }

    throw new Error(`Feishu auth failed: ${res.msg}`);
  }

  /** List approval instances */
  async listInstances(params: InstanceListParams): Promise<InstanceListResult> {
    const token = await this.getToken();
    const query = new URLSearchParams();
    if (params.page_size) query.set('page_size', String(params.page_size));
    if (params.page_token) query.set('page_token', params.page_token);
    if (params.start_time) query.set('start_time', String(params.start_time));
    if (params.end_time) query.set('end_time', String(params.end_time));
    if (params.status) query.set('status', params.status);

    const res = await this.fetch<FeishuApiResponse<InstanceListResult>>(
      `/approval/v4/instances?${query}`,
      { method: 'GET', token },
    );

    if (res.code === 0 && res.data) {
      return res.data;
    }
    throw new Error(`Feishu list instances failed: ${res.msg}`);
  }

  /** Get instance detail — parses form fields into key-value pairs */
  async getInstanceDetail(instanceCode: string): Promise<{
    approvalName: string;
    approvalCode: string;
    status: string;
    applicant: { id: string; name: string };
    formData: Record<string, unknown>;
  }> {
    const token = await this.getToken();
    const res = await this.fetch<FeishuApiResponse<ApprovalInstance>>(
      `/approval/v4/instances/${instanceCode}`,
      { method: 'GET', token },
    );

    if (res.code !== 0 || !res.data) {
      throw new Error(`Feishu get instance failed: ${res.msg}`);
    }

    const inst = res.data;
    const formData: Record<string, unknown> = {};

    // Parse form data
    try {
      const parsed = JSON.parse(inst.form_data);
      if (Array.isArray(parsed)) {
        for (const field of parsed) {
          if (field.name) formData[field.name] = field.value;
        }
      } else if (typeof parsed === 'object') {
        Object.assign(formData, parsed);
      }
    } catch {
      // Use form array if available
      if (inst.form) {
        for (const f of inst.form) {
          formData[f.name] = f.value;
        }
      }
    }

    return {
      approvalName: inst.approval_name,
      approvalCode: inst.approval_code,
      status: inst.status,
      applicant: {
        id: inst.applicant.open_id,
        name: inst.applicant.user_name,
      },
      formData,
    };
  }

  /** Approve an instance */
  async approve(instanceCode: string, comment = 'LarkFlow: Auto-approved by rule'): Promise<boolean> {
    const token = await this.getToken();
    const res = await this.post<FeishuApiResponse<Record<string, unknown>>>(
      `/approval/v4/instances/${instanceCode}/approve`,
      { instance_code: instanceCode, comment },
      token,
    );
    return res.code === 0;
  }

  /** Reject an instance */
  async reject(instanceCode: string, comment = 'LarkFlow: Auto-rejected by rule'): Promise<boolean> {
    const token = await this.getToken();
    const res = await this.post<FeishuApiResponse<Record<string, unknown>>>(
      `/approval/v4/instances/${instanceCode}/reject`,
      { instance_code: instanceCode, comment },
      token,
    );
    return res.code === 0;
  }

  /** Send notification to Feishu chat */
  async sendMessage(chatId: string, text: string): Promise<boolean> {
    const token = await this.getToken();
    const content = JSON.stringify({ text });
    const res = await this.post<FeishuApiResponse<Record<string, unknown>>>(
      `/im/v1/messages?receive_id_type=chat_id`,
      { receive_id: chatId, msg_type: 'text', content },
      token,
    );
    return res.code === 0;
  }

  private async post<T>(path: string, body: Record<string, unknown>, token?: string): Promise<T> {
    return this.fetch<T>(path, { method: 'POST', body, token });
  }

  private async fetch<T>(path: string, opts: {
    method: string;
    body?: Record<string, unknown>;
    token?: string;
  }): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (opts.token) {
      headers['Authorization'] = `Bearer ${opts.token}`;
    }

    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method: opts.method,
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    return res.json();
  }
}
