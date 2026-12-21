const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const {
  isClosedMessage,
  isTourPost,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  syncToursToWeb,
  loadExistingTours,
} = require("./parser");
const { updateRealTimeReports } = require("./report-logger");
const { enrichTourMedia } = require("./media-enricher");

const ROOT_DIR = __dirname;
const CONFIG_PATH = path.join(ROOT_DIR, "tool-config.json");
const SESSION_DIR = path.join(ROOT_DIR, "zalo-session");

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

function runCleanupOnly() {
  const before = loadExistingTours(ROOT_DIR);
  const after = pruneExpiredTours(before);
  const removed = before
    .filter((b) => !after.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));

  syncToursToWeb(after, ROOT_DIR);
  updateRealTimeReports(after, removed, ROOT_DIR);
  console.log(
    `[Cleanup] Đã kiểm tra ${before.length} tour -> xóa ${removed.length} tour hết hạn. Còn lại: ${after.length}.`
  );
}

async function selectZaloLabel(page, labelName) {
  // Tìm nút "Phân loại" trên thanh lọc hội thoại của Zalo Web
  const filterBtn = page
    .locator('text="Phân loại", [data-translate-inner="STR_LABEL"], .conv-filter-label')
    .first();

  if (await filterBtn.isVisible().catch(() => false)) {
    await filterBtn.click();
    await page.waitForTimeout(600);

    // Chọn thẻ phân loại (mặc định: "Du lịch")
    const labelItem = page.locator(`text=/^\\s*${labelName}\\s*$/i`).first();
    if (await labelItem.isVisible().catch(() => false)) {
      await labelItem.click();
      await page.waitForTimeout(1000);
      return true;
    }
  }
  return false;
}

async function scanLabelGroups(page, cfg) {
  const beforePrune = loadExistingTours(ROOT_DIR);
  let tours = pruneExpiredTours(beforePrune);
  const deletedEvents = beforePrune
    .filter((b) => !tours.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));
  const initialCount = beforePrune.length;

  const selected = await selectZaloLabel(page, cfg.zaloLabelName);
  if (!selected) {
    console.log(
      `[Zalo] Chưa nhấn được bộ lọc thẻ "${cfg.zaloLabelName}", chuyển sang tìm trực tiếp các nhóm mục tiêu đã cấu hình.`
    );
  }

  // Lấy danh sách cuộc trò chuyện hiển thị; nếu chưa lọc theo thẻ thì lọc theo targetGroupKeywords
  const groupItems = page.locator('[data-id^="div_LastReceivedMsg_"], .msg-item');
  const totalVisible = Math.min(await groupItems.count(), 25);
  const targetKeywords = (cfg.targetGroupKeywords || []).map((k) => k.toLowerCase());
  const matchedIndices = [];

  for (let idx = 0; idx < totalVisible; idx++) {
    const rawName = ((await groupItems.nth(idx).innerText().catch(() => "")) || "").split("\n")[0]?.trim() || "";
    if (selected) {
      matchedIndices.push({ idx, groupName: rawName || `Nhóm ${idx + 1}` });
    } else if (targetKeywords.some((kw) => rawName.toLowerCase().includes(kw))) {
      matchedIndices.push({ idx, groupName: rawName });
    }
  }

  console.log(
    `[Zalo] Sẽ quét ${matchedIndices.length} nhóm trong thẻ "${cfg.zaloLabelName}" (${matchedIndices.map((g) => g.groupName).join(", ") || "chưa thấy"}).`
  );

  for (const { idx, groupName } of matchedIndices) {
    try {
      const item = groupItems.nth(idx);
      await item.click();
      await page.waitForTimeout(1200);

      // Đọc các khung tin nhắn gần nhất kèm tên người gửi, giờ gửi và ảnh đính kèm
      const msgCards = page.locator(".chat-item, [data-id='div_ReceivedMsg_Text']");
      const msgCount = await msgCards.count();
      const startIdx = Math.max(0, msgCount - 12);
      let lastSender = "Thành viên nhóm";
      let lastImageUrl = "";

      for (let m = startIdx; m < msgCount; m++) {
        const card = msgCards.nth(m);
        const senderEl = card.locator(".message-sender-name-content, .sender-name").first();
        if (await senderEl.isVisible().catch(() => false)) {
          const s = (await senderEl.innerText().catch(() => "")).trim();
          if (s) lastSender = s;
        }

        const imgEl = card.locator("img.chat-message-picture__photo, .card--photo img, img[src^='https://']").first();
        if (await imgEl.isVisible().catch(() => false)) {
          const src = await imgEl.getAttribute("src").catch(() => "");
          if (src && !src.includes("avatar")) lastImageUrl = src;
        }

        const timeEl = card.locator(".card-send-time__sendTime, .msg-time").first();
        const msgTime = (await timeEl.innerText().catch(() => "")).trim();

        const textEl = card.locator(".text, .card--text, [data-id='div_ReceivedMsg_Text']").first();
        const text = (
          (await textEl.innerText().catch(() => "")) ||
          (await card.innerText().catch(() => ""))
        ).trim();
        if (!text) continue;

        // 1. Nếu là tin báo đóng tour / hết chỗ -> tự động xóa tour tương ứng
        if (isClosedMessage(text, cfg)) {
          const remaining = removeClosedToursByMessage(tours, text);
          if (remaining.length < tours.length) {
            const removedClosed = tours
              .filter((t) => !remaining.some((r) => r.id === t.id))
              .map((t) => ({ ...t, reason: "Đã tự động xóa (Nhóm báo đóng/hết chỗ)" }));
            deletedEvents.push(...removedClosed);
            console.log(
              `[Auto-Delete] Đã gỡ ${removedClosed.length} tour báo đóng/hết chỗ từ nhóm "${groupName}".`
            );
            tours = remaining;
          }
          continue;
        }

        // 2. Nếu là bài đăng tour -> parse, đổi SĐT/Zalo sang số mới, bổ sung ảnh/video web và lưu
        if (isTourPost(text, cfg)) {
          const baseParsed = parseTourMessage(
            { text, imageUrl: lastImageUrl, groupName, senderName: lastSender, postedTime: msgTime },
            cfg
          );
          const parsed = await enrichTourMedia(baseParsed, true);
          const existsIdx = tours.findIndex((t) => t.id === parsed.id);
          if (existsIdx === -1) {
            tours.unshift(parsed);
            console.log(
              `[New Tour] + "${parsed.title}" | Nhóm: ${groupName} | Người đăng: ${lastSender} | Giờ: ${parsed.postedTime}`
            );
          } else {
            tours[existsIdx] = { ...tours[existsIdx], ...parsed };
          }
        }
      }
    } catch (err) {
      console.warn(`[Warn] Bỏ qua nhóm "${groupName}":`, err.message);
    }
  }

  // Luôn dọn dẹp các tour hết hạn và giới hạn số lượng tối đa
  tours = pruneExpiredTours(tours).slice(0, cfg.maxTours || 30);
  syncToursToWeb(tours, ROOT_DIR);
  updateRealTimeReports(tours, deletedEvents, ROOT_DIR);
  console.log(
    `[Sync] Đã cập nhật Web Bio (${initialCount} -> ${tours.length} tour) & xuất báo cáo Excel/Word thời gian thực.`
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
          console.log("[GitHub] Đã tự động đẩy tour mới lên GitHub Pages!");
        }
      }
    } catch (err) {
      console.warn("[GitHub] Chưa thể tự động push:", err.message);
    }
  }
}

async function main() {
  if (process.argv.includes("--cleanup-only")) {
    runCleanupOnly();
    return;
  }

  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    console.error("Chưa cài Playwright! Hãy chạy lệnh: npm install && npx playwright install chromium");
    process.exit(1);
  }

  const cfg = loadConfig();
  console.log(`=== ZALO AUTO TRAVEL MONITOR ===`);
  console.log(`- Thẻ phân loại theo dõi: "${cfg.zaloLabelName}"`);
  console.log(`- SĐT/Zalo thay thế: ${cfg.contactPhoneDisplay} (${cfg.zaloUrl})`);
  console.log(`- Chu kỳ quét: mỗi ${cfg.pollIntervalSeconds} giây`);

  const context = await playwright.chromium.launchPersistentContext(SESSION_DIR, {
    headless: false,
    viewport: { width: 1280, height: 820 },
  });

  const page = context.pages()[0] || (await context.newPage());
  await page.goto("https://chat.zalo.me/", { waitUntil: "domcontentloaded" });

  console.log("👉 Nếu chưa đăng nhập, hãy quét mã QR trên cửa sổ Zalo Web vừa mở.");
  console.log("👉 Tool sẽ tự động quét thẻ 'Du lịch' sau 15 giây...");

  await page.waitForTimeout(15000);

  const runCycle = async () => {
    try {
      await scanLabelGroups(page, loadConfig());
    } catch (err) {
      console.error("[Error] Lỗi chu kỳ quét:", err.message);
    }
  };

  await runCycle();
  setInterval(runCycle, (cfg.pollIntervalSeconds || 30) * 1000);
}

main();
