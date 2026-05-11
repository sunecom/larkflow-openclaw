# LarkFlow 新手入门

本文档帮你从零开始配置 LarkFlow，实现飞书审批自动处理。

---

## 前置条件

1. ✅ OpenClaw 已安装并正常运行
2. ✅ 飞书通道已配置（`channels.feishu`）
3. ✅ 你有飞书管理后台的审批管理员权限（可选，用于配置审批 Webhook）

---

## 第一步：安装 LarkFlow

```bash
# 方法1：本地安装（推荐开发阶段）
cd path/to/larkflow
npm install
npm run build
openclaw plugins install -l ./

# 方法2：验证安装
openclaw plugins list | grep larkflow
```

## 第二步：配置规则

编辑 `~/.openclaw/openclaw.json`，添加：

```json5
{
  plugins: {
    entries: {
      larkflow: {
        enabled: true,
        config: {
          feishuChatId: "oc_xxxxxxxxxxxxx", // 替换为你的飞书群 chat_id
          notifyOnAction: true,
          rules: [
            {
              name: "小额报销自动通过",
              priority: 1,
              match: {
                titleContains: ["报销"],
                amountMax: 5000,
              },
              action: "auto_approve",
              reason: "≤ ¥5,000，自动通过",
            },
            {
              name: "短假自动通过",
              priority: 2,
              match: {
                titleContains: ["请假", "休假"],
                amountMax: 3, // 3天
              },
              action: "auto_approve",
              reason: "≤ 3天，自动通过",
            },
          ],
        },
      },
    },
  },
}
```

## 第三步：重启并测试

```bash
openclaw gateway restart
```

然后在飞书里用 agent 发：
```
/larkflow_approval_status
```

应该返回类似：
```json
{
  "status": "running",
  "rulesCount": 2,
  "feishuChatId": "oc_xxxxxxxxxxxxx",
  "notifyOnAction": true
}
```

## 第四步：测试审批处理

模拟一个报销审批：

```
请处理审批：报销申请 - 金额 ¥3,000，申请人张三
```

LarkFlow 会识别到"报销"关键词，金额 ≤ ¥5,000，自动触发通过规则。

---

## 常见场景配置

### 场景1：财务审批自动化

```json5
{
  rules: [
    // ≤¥2,000 秒批
    {
      name: "小额秒批", priority: 1,
      match: { amountMax: 2000 },
      action: "auto_approve",
      reason: "小额报销秒批规则",
    },
    // ¥2,000-¥10,000 AI 审核
    {
      name: "中额AI审核", priority: 2,
      match: { amountMin: 2000, amountMax: 10000 },
      action: "ai_decide",
    },
    // >¥10,000 转人工
    {
      name: "大额转人工", priority: 3,
      match: { amountMin: 10000 },
      action: "forward",
      forwardTo: "ou_cfo_open_id_here",
    },
  ],
}
```

### 场景2：请假审批

```json5
{
  rules: [
    {
      name: "短假自动通过", priority: 1,
      match: { titleContains: ["请假", "休假"], amountMax: 3 },
      action: "auto_approve",
    },
    {
      name: "长假AI审核", priority: 2,
      match: { titleContains: ["请假", "休假"], amountMin: 3 },
      action: "ai_decide",
    },
  ],
}
```

---

## 获取 feishuChatId

1. 打开飞书 → 目标群聊
2. URL 中 `?chat_id=` 后面的参数
3. 或通过 `feishu_chat_search` 获取

---

## 问题排查

| 问题 | 排查 |
|------|------|
| 插件未加载 | 检查 `openclaw plugins list` 是否显示 larkflow |
| 规则不生效 | 检查规则 `priority` 排序，第一条匹配即停止 |
| AI 决策不准确 | 自定义 `aiDecidePrompt`，提供更具体的公司政策描述 |
| 飞书通知没收到 | 确认 `feishuChatId` 正确，飞书通道已启动 |
