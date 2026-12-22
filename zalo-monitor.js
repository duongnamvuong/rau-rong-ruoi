const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const {
  cleanSpaces,
  isClosedMessage,
  isTourPost,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  findDuplicateTourIndex,
  syncToursToWeb,
  loadExistingTours,
} = require("./parser");
const { assignTourCodes, updateRealTimeReports } = require("./report-logger");
const { enrichTourMedia, loadCatalog } = require("./media-enricher");
const { loadApiKey, aiRewriteTour, generateAICover } = require("./ai-assistant");

const ROOT_DIR = __dirname;
const CONFIG_PATH = path.join(ROOT_DIR, "tool-config.json");
const SESSION_DIR = path.join(ROOT_DIR, "zalo-session");

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

async function runCleanupOnly() {
  const cfg = loadConfig();
  const before = loadExistingTours(ROOT_DIR);
  const after = assignTourCodes(pruneExpiredTours(before), ROOT_DIR);
  const removed = before
    .filter((b) => !after.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));

  syncToursToWeb(after, ROOT_DIR);
  await updateRealTimeReports(after, removed, ROOT_DIR, cfg);
  console.log(
    `[Cleanup] Đã kiểm tra ${before.length} tour -> xóa ${removed.length} tour hết hạn. Còn lại: ${after.length}.`
  );
}

/**
 * Đợi Zalo Web tải xong danh sách hội thoại sau khi mở trang.
 */
async function waitForZaloConversations(page, maxWaitSeconds = 40) {
  for (let i = 0; i < maxWaitSeconds; i++) {
    const count = await page
      .locator('.msg-item[data-id="div_TabMsg_ThrdChItem"]')
      .count()
      .catch(() => 0);
    if (count > 0) return true;
    await page.waitForTimeout(1000);
  }
  return false;
}

/**
 * Bật bộ lọc thẻ phân loại "du lịch" trên Zalo Web và đóng menu popover gọn gàng.
 */
async function ensureLabelFilterActive(page, labelName) {
  const filterBtn = page.locator(".label-filter-preview").first();
  if (!(await filterBtn.isVisible().catch(() => false))) return false;

  const currentLabel = cleanSpaces(await filterBtn.innerText().catch(() => "")).trim();
  const labelRe = new RegExp(`^\\s*${labelName}\\s*$`, "i");

  // Nếu nút Phân loại đã đang ở trạng thái lọc đúng thẻ "du lịch" rồi thì không bấm lại (tránh bỏ tích!)
  if (labelRe.test(currentLabel)) {
    return true;
  }

  await filterBtn.click();
  await page.waitForTimeout(800);

  const menuItem = page.locator(".zmenu-item").filter({ hasText: labelRe }).first();
  if (await menuItem.isVisible().catch(() => false)) {
    await menuItem.click();
    await page.waitForTimeout(1000);
    // Đóng menu popover để không che danh sách nhóm bên dưới
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(500);
    const popoverStillOpen = await page.locator(".popover-v3").isVisible().catch(() => false);
    if (popoverStillOpen) {
      await filterBtn.click().catch(() => {});
      await page.waitForTimeout(400);
    }
    return true;
  }

  await page.keyboard.press("Escape").catch(() => {});
  return false;
}

/**
 * Lấy danh sách tên chính xác của các nhóm thuộc thẻ phân loại "du lịch" (hoặc từ khóa cấu hình).
 */
async function discoverTargetGroups(page, cfg) {
  const labelSelected = await ensureLabelFilterActive(page, cfg.zaloLabelName);
  const rows = page.locator('.msg-item[data-id="div_TabMsg_ThrdChItem"]');
  const count = await rows.count().catch(() => 0);

  const discovered = [];
  const targetKws = (cfg.targetGroupKeywords || []).map((k) => cleanSpaces(k).toLowerCase());

  for (let i = 0; i < count; i++) {
    const rawTitle = await rows
      .nth(i)
      .locator(".conv-item-title__name")
      .innerText()
      .catch(() => "");
    const title = cleanSpaces(rawTitle).trim();
    if (!title) continue;

    if (labelSelected) {
      if (!discovered.includes(title)) discovered.push(title);
    } else if (targetKws.some((kw) => title.toLowerCase().includes(kw))) {
      if (!discovered.includes(title)) discovered.push(title);
    }
  }

  // Nếu chưa thấy đủ các nhóm mục tiêu trong danh sách hiện tại, bổ sung từ khóa để tìm qua ô Search
  for (const kw of cfg.targetGroupKeywords || []) {
    const normKw = cleanSpaces(kw).toLowerCase();
    if (!discovered.some((d) => d.toLowerCase().includes(normKw))) {
      discovered.push(kw);
    }
  }

  return discovered;
}

/**
 * Mở chính xác một nhóm chat theo tên (bấm trực tiếp hoặc tìm qua ô Tìm kiếm).
 */
async function openGroupByName(page, groupQuery) {
  // Đảm bảo không còn popover nào đang che
  if (await page.locator(".popover-v3").isVisible().catch(() => false)) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);
  }

  const rows = page.locator('.msg-item[data-id="div_TabMsg_ThrdChItem"]');
  const rowCount = await rows.count().catch(() => 0);
  const normQuery = cleanSpaces(groupQuery).toLowerCase();

  for (let i = 0; i < rowCount; i++) {
    const nameEl = rows.nth(i).locator(".conv-item-title__name").first();
    const title = cleanSpaces(await nameEl.innerText().catch(() => "")).trim();
    if (title && title.toLowerCase().includes(normQuery)) {
      await nameEl.click({ timeout: 5000 });
      await page.waitForTimeout(1800);
      return title;
    }
  }

  // Dự phòng: tìm qua ô Tìm kiếm #contact-search-input
  const searchInput = page.locator("#contact-search-input").first();
  if (await searchInput.isVisible().catch(() => false)) {
    await searchInput.click();
    await searchInput.fill(groupQuery);
    await page.waitForTimeout(1400);

    const searchRows = page.locator(".conv-item-title__name");
    const sCount = await searchRows.count().catch(() => 0);
    for (let j = 0; j < sCount; j++) {
      const title = cleanSpaces(await searchRows.nth(j).innerText().catch(() => "")).trim();
      if (title && title.toLowerCase().includes(normQuery)) {
        await searchRows.nth(j).click({ timeout: 5000 });
        await page.waitForTimeout(1800);
        return title;
      }
    }
    await page.keyboard.press("Escape").catch(() => {});
  }

  return null;
}

/**
 * Cuộn ngược khung chat lên nhiều lần để tải thêm các tin nhắn tour cũ còn hạn.
 */
async function scrollUpChatHistory(page, rounds = 6) {
  // Đợi khung tin nhắn xuất hiện
  for (let w = 0; w < 10; w++) {
    const c = await page.locator(".chat-item").count().catch(() => 0);
    if (c > 0) break;
    await page.waitForTimeout(400);
  }

  await page.mouse.move(780, 420);
  for (let s = 0; s < rounds; s++) {
    await page.mouse.wheel(0, -3600);
    await page.waitForTimeout(850);
  }
}

/**
 * Trích xuất danh sách tin nhắn trong nhóm đang mở từ DOM thực tế của Zalo Web.
 */
async function extractGroupMessages(page) {
  return page.evaluate(() => {
    const items = Array.from(document.querySelectorAll(".chat-item"));
    let currentSender = "Đối tác Du lịch";
    const results = [];

    for (const el of items) {
      const senderNode = el.querySelector(
        ".card-sender-name, .message-sender-name-content, [class*='sender-name']"
      );
      if (senderNode && senderNode.innerText) {
        const s = senderNode.innerText.replace(/\u00a0/g, " ").trim();
        if (s) currentSender = s;
      }

      const timeNode = el.querySelector(".card-send-time__sendTime, [class*='sendTime']");
      const time = timeNode ? timeNode.innerText.replace(/\u00a0/g, " ").trim() : "";

      const textNode = el.querySelector(
        '[data-id="div_ReceivedMsg_Text"], [data-id="div_SentMsg_Text"], .text-message__container'
      );
      const text = textNode ? textNode.innerText.replace(/\u00a0/g, " ").trim() : "";

      // Chỉ lấy ảnh nội dung thật (bỏ qua avatar ava-talk, icon reaction, emoji, blob:)
      let imageUrl = "";
      const imgs = Array.from(el.querySelectorAll("img"));
      for (const img of imgs) {
        const src = img.src || "";
        const cls = typeof img.className === "string" ? img.className : "";
        if (
          src.startsWith("https://") &&
          !src.includes("ava-talk") &&
          !src.includes("avatar") &&
          !src.includes("iconlike") &&
          !src.includes("emoji") &&
          !src.includes("res-zalo.zadn.vn/upload/media") &&
          !cls.includes("a-child") &&
          !cls.includes("react")
        ) {
          imageUrl = src;
          break;
        }
      }

      if (text || imageUrl) {
        results.push({
          sender: currentSender,
          time,
          text,
          imageUrl,
        });
      }
    }
    return results;
  });
}

async function scanLabelGroups(page, cfg) {
  const ready = await waitForZaloConversations(page, 35);
  if (!ready) {
    console.log(
      "[Zalo] Chưa thấy danh sách hội thoại (có thể chưa quét mã QR đăng nhập Zalo Web). Sẽ thử lại ở chu kỳ sau..."
    );
    return;
  }

  const now = new Date();
  const beforePrune = loadExistingTours(ROOT_DIR);
  let tours = pruneExpiredTours(beforePrune, now.getTime());
  const deletedEvents = beforePrune
    .filter((b) => !tours.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));
  const initialCount = beforePrune.length;

  const groupTargets = await discoverTargetGroups(page, cfg);
  console.log(
    `[Zalo] Sẽ quét ${groupTargets.length} nhóm du lịch: ${groupTargets.join(" | ")}`
  );

  let newAdded = 0;

  for (const target of groupTargets) {
    try {
      // Đảm bảo bộ lọc thẻ "du lịch" được bật lại nếu trước đó dùng ô Search
      await ensureLabelFilterActive(page, cfg.zaloLabelName).catch(() => {});

      const openedGroupName = await openGroupByName(page, target);
      if (!openedGroupName) {
        console.log(`[Zalo] Không mở được nhóm "${target}".`);
        continue;
      }

      await scrollUpChatHistory(page, 6);
      const messages = await extractGroupMessages(page);
      console.log(
        `[Zalo] Nhóm "${openedGroupName}": đọc được ${messages.length} tin nhắn (cả cũ & mới).`
      );

      let pendingPhoto = "";

      for (const msg of messages) {
        if (msg.imageUrl) {
          pendingPhoto = msg.imageUrl;
        }
        if (!msg.text) continue;

        // 1. Nếu là tin báo đóng tour / hết chỗ -> tự động gỡ tour tương ứng
        if (isClosedMessage(msg.text, cfg)) {
          const remaining = removeClosedToursByMessage(tours, msg.text);
          if (remaining.length < tours.length) {
            const removedClosed = tours
              .filter((t) => !remaining.some((r) => r.id === t.id))
              .map((t) => ({ ...t, reason: "Đã tự động xóa (Nhóm báo đóng/hết chỗ)" }));
            deletedEvents.push(...removedClosed);
            console.log(
              `  - [Auto-Delete] Đã gỡ ${removedClosed.length} tour báo đóng/hết chỗ trong "${openedGroupName}".`
            );
            tours = remaining;
          }
          continue;
        }

        // 2. Nếu là bài đăng tour -> parse, kiểm tra còn hạn không, chống trùng, bổ sung ảnh/video
        if (isTourPost(msg.text, cfg)) {
          const baseParsed = parseTourMessage(
            {
              text: msg.text,
              imageUrl: msg.imageUrl || pendingPhoto,
              groupName: openedGroupName,
              senderName: msg.sender,
              postedTime: msg.time,
            },
            cfg,
            now
          );
          pendingPhoto = "";

          // Bỏ qua ngay nếu ngày khởi hành của bài cũ này đã qua
          const expMs = new Date(baseParsed.expiresAt).getTime();
          if (!Number.isNaN(expMs) && expMs < now.getTime()) {
            continue;
          }

          const dupIdx = findDuplicateTourIndex(tours, baseParsed);
          if (dupIdx === -1) {
            let candidate = baseParsed;
            // Nếu có AI_API_KEY trong .env: dùng Gemini AI biên tập lại tiêu đề/mô tả và tự tạo ảnh bìa nếu là địa danh mới
            if (loadApiKey() && cfg.enableAiPolish !== false) {
              candidate = await aiRewriteTour(candidate).catch(() => candidate);
              const cat = loadCatalog();
              if (!cat.destinations[candidate.location]?.images?.length) {
                await generateAICover({ destination: candidate.location }).catch(() => {});
              }
            }
            const enriched = await enrichTourMedia(candidate, true);
            tours.unshift(enriched);
            newAdded++;
            console.log(
              `  + [Tour mới] "${enriched.title}" | Giá: ${enriched.price} | Tuyến: ${enriched.category.join(",")} | Hạn: ${enriched.expiresAt.slice(0, 10)}`
            );
          }
        }
      }
    } catch (err) {
      console.warn(`[Warn] Lỗi khi quét nhóm "${target}":`, err.message);
    }
  }

  tours = assignTourCodes(pruneExpiredTours(tours, now.getTime()).slice(0, cfg.maxTours || 40), ROOT_DIR);
  syncToursToWeb(tours, ROOT_DIR);
  const reportRes = await updateRealTimeReports(tours, deletedEvents, ROOT_DIR, cfg);
  const sheetNote = reportRes.sheet?.synced
    ? reportRes.sheet.skipped
      ? "Google Sheets (đã đồng bộ)"
      : "đã cập nhật Google Sheets online"
    : "chưa cấu hình Google Sheets";
  console.log(
    `[Sync] Hoàn tất! Trước: ${initialCount} -> Hiện có: ${tours.length} tour hoạt động (thêm mới ${newAdded}) | ${sheetNote}.`
  );

  if (cfg.autoGitPush) {
    try {
      const remotes = execSync("git remote", { cwd: ROOT_DIR, encoding: "utf8" }).trim();
      if (remotes) {
        execSync("git add tours-data.js tours-data.json", { cwd: ROOT_DIR, stdio: "ignore" });
        const diff = execSync("git status --porcelain tours-data.js tours-data.json", {
          cwd: ROOT_DIR,
          encoding: "utf8",
        }).trim();
        if (diff) {
          execSync('git commit -m "chore: auto sync Zalo tours"', { cwd: ROOT_DIR, stdio: "ignore" });
          execSync("git push", { cwd: ROOT_DIR, stdio: "ignore" });
          console.log("[GitHub] Đã tự động đẩy danh sách tour mới lên GitHub Pages!");
        }
      }
    } catch (err) {
      console.warn("[GitHub] Chưa thể tự động push:", err.message);
    }
  }
}

async function main() {
  if (process.argv.includes("--cleanup-only")) {
    await runCleanupOnly();
    return;
  }

  const runOnce = process.argv.includes("--once");
  const isBg = process.argv.includes("--headless");

  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    console.error("Chưa cài Playwright! Hãy chạy lệnh: npm install && npx playwright install chromium");
    process.exit(1);
  }

  const cfg = loadConfig();
  console.log(`=== ROSE RONG RUỔI — ZALO AUTO TRAVEL BOT ===`);
  console.log(`- Thẻ phân loại theo dõi: "${cfg.zaloLabelName}"`);
  console.log(`- SĐT/Zalo thay thế: ${cfg.contactPhoneDisplay} (${cfg.zaloUrl})`);
  console.log(`- Chu kỳ quét: ${runOnce ? "Chạy 1 lần (--once)" : `mỗi ${cfg.pollIntervalSeconds} giây`}`);

  // Zalo Web chặn chromium-headless-shell cũ; dùng Chrome thật đặt ẩn ngoài màn hình khi bật --headless
  const launchArgs = isBg
    ? ["--window-position=-32000,-32000", "--window-size=1280,860"]
    : [];

  const context = await playwright.chromium.launchPersistentContext(SESSION_DIR, {
    headless: false,
    viewport: { width: 1280, height: 860 },
    args: launchArgs,
  });

  const page = context.pages()[0] || (await context.newPage());
  await page.goto("https://chat.zalo.me/", { waitUntil: "load", timeout: 45000 });

  if (runOnce) {
    await scanLabelGroups(page, loadConfig());
    await context.close();
    return;
  }

  const runCycle = async () => {
    if (runCycle._busy) return;
    runCycle._busy = true;
    try {
      await scanLabelGroups(page, loadConfig());
    } catch (err) {
      console.error("[Error] Lỗi chu kỳ quét:", err.message);
    } finally {
      runCycle._busy = false;
    }
  };

  await runCycle();
  setInterval(runCycle, (cfg.pollIntervalSeconds || 300) * 1000);
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});
