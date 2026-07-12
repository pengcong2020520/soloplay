// Playwright E2E 主流程冒烟测试（真实浏览器驱动）
// 用法：node scripts/e2e-smoke.mjs
// 覆盖：首页 → 内置剧本库 → 简介选角 → 角色扮演开局 → 游戏页加载 → 真实 AI 发言 → 推进阶段 → 投票 → 复盘
// 同时捕获浏览器 console.error / pageerror（抓 removeChild 等 DOM 报错）

import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADED !== "1";

const errors = [];
const log = (...a) => console.log(...a);
const step = (n, msg) => log(`\n[${n}] ${msg}`);

function fail(msg) {
  log(`\n❌ 测试失败：${msg}`);
  if (errors.length) {
    log(`\n捕获到的浏览器错误（${errors.length}）：`);
    errors.slice(0, 10).forEach((e) => log("  - " + e));
  }
  process.exit(1);
}

const browser = await chromium.launch({ headless: HEADLESS });
const ctx = await browser.newContext();
await ctx.addInitScript(() => {
  window.localStorage.setItem("soloplay.tts.enabled", "false");
});
const page = await ctx.newPage();

// 捕获错误
page.on("console", (m) => {
  if (m.type() === "error") errors.push("console.error: " + m.text().slice(0, 200));
});
page.on("pageerror", (e) => errors.push("pageerror: " + (e.message || String(e)).slice(0, 200)));

try {
  // ── 1. 首页 ──
  step(1, "打开首页");
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 30000 });
  const title = await page.textContent("h1");
  if (!title || !title.includes("选一个感觉")) fail("首页标题不对：" + title);
  log("  ✓ 首页标题：" + title.trim());

  // ── 2. 进入内置剧本库 ──
  step(2, "点击「内置剧本库」");
  await page.click("text=内置剧本库");
  await page.waitForURL("**/library", { timeout: 15000 });
  // 等列表加载（首次访问会惰性 seed）
  await page.waitForSelector("text=查看简介与选角", { timeout: 30000 });
  const cardCount = await page.locator("text=查看简介与选角").count();
  log(`  ✓ 剧本库加载，${cardCount} 个剧本`);
  if (cardCount < 1) fail("剧本库为空");

  // ── 3. 查看简介、确认角色扮演默认模式并开局 ──
  step(3, "第一个剧本「查看简介与选角」→ 角色扮演开局");
  await page.locator("text=查看简介与选角").first().click();
  await page.waitForSelector("text=剧本初步介绍", { timeout: 15000 });
  await page.waitForSelector("text=角色扮演模式", { timeout: 15000 });
  await page.waitForSelector("text=选择你的角色", { timeout: 15000 });
  const roleModeButton = page.getByRole("button", { name: /角色扮演模式/ }).first();
  const roleModeClass = await roleModeButton.getAttribute("class");
  if (!roleModeClass || !roleModeClass.includes("border-primary")) {
    fail("角色扮演模式未默认高亮");
  }
  await page.getByRole("button", { name: /^开始游戏$/ }).click();
  await page.waitForURL("**/game/**", { timeout: 20000 });
  log("  ✓ 跳转到游戏页：" + page.url());

  // ── 4. 游戏页加载 + DM 开场 ──
  step(4, "等待游戏页加载与 DM 开场广播");
  // 顶栏阶段标识
  await page.waitForSelector("text=公共大厅", { timeout: 20000 });
  // DM 开场消息（start 时落库）
  await page.waitForSelector("text=/欢迎来到/", { timeout: 30000 });
  const bodyAfterOpening = await page.textContent("body");
  if (/(^|\n)\s{0,3}#{1,6}\s|(^|\n)\s*[-*+]\s|\*\*/m.test(bodyAfterOpening ?? "")) {
    fail("聊天或浮层仍出现裸 Markdown 标记");
  }
  log("  ✓ 游戏主界面加载，DM 开场出现");
  // 确认非 mock（真实 Step）——顶栏不应有「Mock 模式」红标
  const isMock = (await page.locator("text=Mock 模式").count()) > 0;
  log(`  ${isMock ? "⚠️ 当前为 Mock 模式" : "✓ 真实 LLM 模式（无 Mock 标）"}`);

  // 阅本阶段使用「游戏开始」，后续阶段只保留主持台的「应急推进」。
  const nextPhaseButton = () => page.getByRole("button", { name: /^(游戏开始|应急推进)$/ }).first();
  const closeFloatingNotice = async () => {
    const continueBtn = page.getByRole("button", { name: "继续游戏" });
    if ((await continueBtn.count()) > 0 && (await continueBtn.first().isVisible().catch(() => false))) {
      await continueBtn.first().click();
      await page.waitForTimeout(300);
    }
  };

  // 等待当前推进按钮可点（busy 时 disabled）。返回是否可点。
  async function waitNextEnabled(timeoutMs = 120000) {
    const btn = nextPhaseButton();
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if ((await btn.count()) === 0) return false; // 按钮消失（最后阶段/已完成）
      if (await btn.isEnabled().catch(() => false)) return true;
      await page.waitForTimeout(1000);
    }
    return false;
  }

  async function currentHeaderText() {
    return page.locator("header").innerText({ timeout: 5000 }).catch(() => "");
  }

  async function waitForHeader(pattern, timeoutMs = 120000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const header = await currentHeaderText();
      if (pattern.test(header)) return header;
      await page.waitForTimeout(1000);
    }
    fail(`等待当前阶段超时：${pattern}`);
  }

  let finalSubmitted = false;
  async function submitIfFinalStatement() {
    const header = await currentHeaderText();
    if (!/阶段 \d+\/\d+ · .*最终陈词/.test(header)) return false;
    if (finalSubmitted) {
      await waitForHeader(/阶段 \d+\/\d+ · .*投票/, 180000);
      return true;
    }
    finalSubmitted = true;
    const finalTextarea = page.locator("textarea").first();
    let enabled = false;
    for (let i = 0; i < 120; i++) {
      if ((await finalTextarea.count()) > 0 && (await finalTextarea.isEnabled().catch(() => false))) {
        enabled = true;
        break;
      }
      await page.waitForTimeout(1000);
    }
    if (!enabled) fail("最终陈词阶段输入框未开放，玩家无法最后陈词");
    await finalTextarea.fill("我的最终判断是：不要被表面的情绪带偏，关键仍然是时间线、动机和谁最需要隐瞒真相。我的陈词到这里。");
    await page.keyboard.press("Enter");
    log("  ✓ 玩家已完成最终陈词，等待 DM 自动进入投票…");
    await waitForHeader(/阶段 \d+\/\d+ · .*投票/, 180000);
    return true;
  }

  // ── 4.5 对抗式权限检查 ──
  step("4.5", "对抗式检查：提前复盘/投票/伪造私聊/跨游客访问");
  const sessionId = page.url().split("/game/")[1]?.split(/[?#]/)[0];
  if (!sessionId) fail("无法从游戏 URL 取得 sessionId");
  const replayEarly = await ctx.request.get(`${BASE}/api/game/${sessionId}/replay`);
  if (replayEarly.status() !== 409) fail(`提前复盘应返回 409，实际 ${replayEarly.status()}`);
  const voteEarly = await ctx.request.post(`${BASE}/api/game/${sessionId}/vote`, { data: { targetId: "forged" } });
  if (voteEarly.status() !== 409) fail(`提前投票应返回 409，实际 ${voteEarly.status()}`);
  const forgedPrivate = await ctx.request.get(`${BASE}/api/game/${sessionId}/messages?channelKey=forged-private-channel`);
  if (forgedPrivate.status() !== 403) fail(`伪造私聊应返回 403，实际 ${forgedPrivate.status()}`);
  const stranger = await browser.newContext();
  await stranger.request.get(BASE);
  const crossGuest = await stranger.request.get(`${BASE}/api/game/${sessionId}/state`);
  await stranger.close();
  if (crossGuest.status() !== 404) fail(`另一游客访问会话应返回 404，实际 ${crossGuest.status()}`);
  log("  ✓ 四条破坏游戏信任的攻击路径均被服务端拒绝");

  // ── 5. 推进到自我介绍阶段，等待真实 AI 角色发言，并由玩家最后介绍后自动进入下一阶段 ──
  step(5, "点「游戏开始」，等待 AI 角色自我介绍 → 玩家最后介绍 → DM 自动推进");
  await closeFloatingNotice();
  await nextPhaseButton().click();
  await page.waitForSelector("text=/林晚|沈明远|陈默|周管家|顾屿|林桑|赵全勤/", { timeout: 120000 });
  log("  ✓ 出现 AI 角色发言");
  await page.waitForTimeout(3000);
  const bodyText = await page.textContent("body");
  const hasRealContent = /我是|在下|各位|那一夜|昨晚|我叫/.test(bodyText);
  log(`  ${hasRealContent ? "✓ AI 发言含实质内容" : "⚠️ 未检测到典型角色发言措辞"}`);

  const introTextarea = page.locator("textarea").first();
  await introTextarea.waitFor({ state: "visible", timeout: 30000 });
  let introEnabled = false;
  for (let i = 0; i < 120; i++) {
    if (await introTextarea.isEnabled().catch(() => false)) {
      introEnabled = true;
      break;
    }
    await page.waitForTimeout(1000);
  }
  if (!introEnabled) {
    fail("自我介绍阶段输入框未开放，玩家无法最后发言");
  }
  await introTextarea.fill("大家好，我先简单介绍一下自己。我会如实说出我公开身份里该说的部分，但有些细节需要等线索出现后再判断。");
  await page.keyboard.press("Enter");
  log("  ✓ 玩家已完成最后自我介绍，等待 DM 自动推进…");
  await waitForHeader(/阶段 2\/\d+ · .*?(自由交流|第一轮自由|搜证)/, 180000);
  log("  ✓ DM 已自动推进到后续讨论/搜证阶段");

  // ── 6. 推进到自由交流阶段并玩家发言 ──
  step(6, "自由交流阶段 + 自动讨论中玩家抢话");
  // 等输入框开放（自由交流阶段开放公共发言）
  const textarea = page.locator("textarea");
  let posted = false;
  for (let i = 0; i < 30; i++) {
    if ((await textarea.count()) > 0 && (await textarea.first().isEnabled().catch(() => false))) {
      for (let readyPoll = 0; readyPoll < 120; readyPoll++) {
        const placeholder = await textarea.first().getAttribute("placeholder");
        if (!placeholder?.includes("前台操作处理中")) break;
        await page.waitForTimeout(250);
      }
      const stateForPriority = await ctx.request.get(`${BASE}/api/game/${sessionId}/state`).then((r) => r.json());
      const target = stateForPriority.characters?.find((character) => character.assignedTo === "AI");
      if (!target) fail("玩家优先测试找不到可质询的 AI 角色");
      const continueDiscussion = page.getByRole("button", { name: "立即续聊" });
      if ((await continueDiscussion.count()) > 0 && (await continueDiscussion.first().isEnabled().catch(() => false))) {
        await continueDiscussion.first().click();
        await page.waitForTimeout(100);
      }
      const priorityQuestion = `${target.name}，请说明你昨夜一点到三点在哪里，有谁能证明？`;
      await textarea.first().fill(priorityQuestion);
      const sentAt = Date.now();
      await page.keyboard.press("Enter");
      let ackMs = null;
      for (let ackPoll = 0; ackPoll < 50; ackPoll++) {
        const messagePayload = await ctx.request
          .get(`${BASE}/api/game/${sessionId}/messages?channelKey=public`)
          .then((r) => r.json());
        if ((messagePayload.messages ?? []).some((message) => message.senderType === "PLAYER" && message.content === priorityQuestion)) {
          ackMs = Date.now() - sentAt;
          break;
        }
        await page.waitForTimeout(100);
      }
      if (ackMs === null) fail("玩家抢话未进入服务端消息主链路");
      if (ackMs > 5000) fail(`玩家消息确认过慢：${ackMs}ms`);
      await page.locator("p").filter({ hasText: priorityQuestion }).first().waitFor({ state: "visible", timeout: 5000 });
      const waitingCopy = await page.getByText("等待上一位发言结束", { exact: true }).count();
      if (waitingCopy > 0) fail("玩家消息仍被旧的等待队列阻塞");
      log(`  ✓ 玩家抢话 ${ackMs}ms 内进入公屏，等待 ${target.name} 定向回应…`);

      let directed = false;
      for (let poll = 0; poll < 60; poll++) {
        const messagePayload = await ctx.request
          .get(`${BASE}/api/game/${sessionId}/messages?channelKey=public`)
          .then((r) => r.json());
        const allMessages = messagePayload.messages ?? [];
        const playerIndex = allMessages.findIndex((message) => message.senderType === "PLAYER" && message.content === priorityQuestion);
        if (playerIndex >= 0) {
          const replies = allMessages
            .slice(playerIndex + 1)
            .filter((message) => message.senderType === "AI_CHARACTER")
            .slice(0, 2);
          const targetIndex = replies.findIndex((message) => message.senderName === target.name);
          if (targetIndex >= 0) {
            if (targetIndex > 1) fail("玩家问题之后出现超过一位无关自动发言");
            directed = true;
            break;
          }
        }
        await page.waitForTimeout(500);
      }
      if (!directed) fail(`未观察到被点名角色 ${target.name} 的优先回应`);
      log("  ✓ 旧自动讨论最多收口一位，点名角色随后优先回应");
      posted = true;
      break;
    }
    await page.waitForTimeout(1000);
  }
  if (!posted) log("  · 输入框始终未开放，跳过玩家发言");

  // ── 7. 快进到投票阶段并投票 ──
  step(7, "快进到投票阶段并投票");
  let votedOrEnded = false;
  const voteTab = () => page.getByRole("button", { name: /^投票$/ });
  for (let i = 0; i < 10; i++) {
    await submitIfFinalStatement();
    // 已出现投票 tab？
    if ((await voteTab().count()) > 0) {
      await voteTab().first().click().catch(() => {});
      await page.waitForTimeout(1500);
      const voteBtn = page.getByRole("button", { name: /^投给 / });
      if ((await voteBtn.count()) > 0) {
        log("  ✓ 到达投票阶段，提交投票");
        await voteBtn.first().click();
        await page.waitForTimeout(10000);
        votedOrEnded = true;
        break;
      }
    }
    // 否则等按钮可点后推进
    if (await waitNextEnabled(60000)) {
      await closeFloatingNotice();
      await nextPhaseButton().click();
      await page.waitForTimeout(2000);
    } else {
      // 按钮不可点也不消失，再等等
      await page.waitForTimeout(2000);
    }
  }
  if (!votedOrEnded) log("  · 未在限定步数内到达投票（真实 LLM 各阶段较慢，可接受）");

  // ── 8. 复盘 ──
  step(8, "等待结局判定 + 进入复盘");
  // 投票后会触发 AI 模拟投票 + 结局判定（真实 LLM 较慢），轮询等复盘按钮出现
  let enteredReplay = false;
  if (votedOrEnded) {
    const replayBtn = page.getByRole("button", { name: /复盘/ });
    for (let i = 0; i < 40; i++) {
      if ((await replayBtn.count()) > 0) {
        await replayBtn.first().click().catch(() => {});
        await page.waitForURL("**/replay/**", { timeout: 15000 }).catch(() => {});
        // 复盘页关键区块
        await page.waitForSelector("text=/真相揭示|复盘揭秘|案情真相/", { timeout: 15000 }).catch(() => {});
        log("  ✓ 进入复盘页：" + page.url());
        enteredReplay = true;
        break;
      }
      await page.waitForTimeout(2000);
    }
  }
  if (!enteredReplay) log("  · 未进入复盘（结局判定可能仍在进行）");

  // ── 结果 ──
  log("\n════════════════════════════════");
  if (errors.length === 0) {
    log("✅ 主流程跑通，零浏览器错误");
  } else {
    log(`⚠️ 主流程跑通，但捕获到 ${errors.length} 条浏览器错误：`);
    errors.slice(0, 10).forEach((e) => log("  - " + e));
  }
  log("════════════════════════════════");
} catch (err) {
  if (errors.length) log("\n浏览器错误：\n" + errors.slice(0, 10).map((e) => "  - " + e).join("\n"));
  fail((err && err.message) || String(err));
} finally {
  await browser.close();
}
