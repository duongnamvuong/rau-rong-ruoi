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
const { loadApiKey, aiRewriteTour, generateTourAICover } = require("./ai-assistant");
const {
  seedExistingToursIfNeeded,
  loadPostedState,
  isAlreadyPostedToTikTok,
  postToursBatchToTikTok,
} = require("./tiktok-poster");

const ROOT_DIR = __dirname;
const CONFIG_PATH = path.join(ROOT_DIR, "tool-config.json");
const SESSION_DIR = path.join(ROOT_DIR, "zalo-session");
const TIKTOK_MEDIA_DIR = path.join(ROOT_DIR, ".tiktok-media");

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
 * Cuộn ngược khung chat lên để tải thêm các tin nhắn tour cũ còn hạn,
 * sau đó cuộn lại về đáy khung chat để các tin nhắn mới nhất + ảnh mới nhất được render đầy đủ trong DOM.
 */
async function scrollUpChatHistory(page, rounds = 4) {
  // Đợi khung tin nhắn xuất hiện
  for (let w = 0; w < 10; w++) {
    const c = await page.locator(".chat-item").count().catch(() => 0);
    if (c > 0) break;
    await page.waitForTimeout(400);
  }

  await page.mouse.move(780, 420);
  for (let s = 0; s < rounds; s++) {
    await page.mouse.wheel(0, -3200);
    await page.waitForTimeout(750);
  }

  // Cuộn lại về cuối khung chat để Zalo nạp đầy đủ ảnh lazy-load của các bài đăng mới nhất
  await page
    .evaluate(() => {
      const items = document.querySelectorAll(".chat-item");
      const last = items[items.length - 1];
      if (last) last.scrollIntoView({ block: "end" });
    })
    .catch(() => {});
  await page.waitForTimeout(900);
}

/**
 * Trích xuất danh sách tin nhắn + toàn bộ ảnh thật (kể cả ảnh gửi rời div_ReceivedMsg_Photo,
 * ảnh lazy-load chưa kịp hiện <img>, blob: và album nhiều ảnh zimg-el) trong nhóm đang mở.
 */
async function extractGroupMessages(page) {
  return page.evaluate(() => {
    const items = Array.from(document.querySelectorAll(".chat-item"));
    let currentSender = "Đối tác Du lịch";
    const results = [];

    for (let domIdx = 0; domIdx < items.length; domIdx++) {
      const el = items[domIdx];
      const msgNode = el.querySelector('[id^="bb_msg_id"], [id^="mtc-"]');
      const msgId = msgNode ? msgNode.id : "";
      const tsMatch = msgId.match(/bb_msg_id_(\d{13})/);
      const msgTimestampMs = tsMatch ? Number(tsMatch[1]) : 0;

      const senderNode = el.querySelector(
        ".card-sender-name, .message-sender-name-content, [class*='sender-name']"
      );
      let explicitSender = "";
      if (senderNode && senderNode.innerText) {
        const s = senderNode.innerText.replace(/\u00a0/g, " ").trim();
        if (s) {
          explicitSender = s.split(/\r?\n/).pop().trim() || s;
          currentSender = explicitSender;
        }
      }

      const timeNode = el.querySelector(".card-send-time__sendTime, [class*='sendTime']");
      const time = timeNode ? timeNode.innerText.replace(/\u00a0/g, " ").trim() : "";

      const textNode = el.querySelector(
        '[data-id="div_ReceivedMsg_Text"], [data-id="div_SentMsg_Text"], [data-id="div_LastReceivedMsg_Text"], [data-id="div_LastSentMsg_Text"], .text-message__container'
      );
      const text = textNode ? textNode.innerText.replace(/\u00a0/g, " ").trim() : "";

      // Nhận diện khung tin nhắn ảnh (kể cả ảnh gửi rời div_ReceivedMsg_Photo / div_LastReceivedMsg_Photo chưa kịp lazy-load <img>)
      const hasPhotoContainer = Boolean(
        el.querySelector(
          '[data-id*="Msg_Photo"], [data-id*="Msg_GrpPhoto"], .chat-message-picture, .photo-group, .card--picture'
        )
      );

      // Lấy toàn bộ ảnh nội dung thật trong tin nhắn (ưu tiên zimg-el / Photo container, kể cả blob: và https:)
      const photoUrls = [];
      let httpsImageUrl = "";
      const imgs = Array.from(el.querySelectorAll("img"));
      for (const img of imgs) {
        const src = img.src || "";
        const cls = typeof img.className === "string" ? img.className : "";
        const dataId = img.closest("[data-id]")?.getAttribute("data-id") || "";

        if (
          !src ||
          src.includes("ava-talk") ||
          src.includes("avatar") ||
          src.includes("iconlike") ||
          src.includes("emoji") ||
          src.includes("res-zalo.zadn.vn/upload/media") ||
          cls.includes("a-child") ||
          cls.includes("react") ||
          cls.includes("emoji")
        ) {
          continue;
        }

        const isZaloPhoto =
          cls.includes("zimg-el") ||
          /Photo|GrpPhoto/i.test(dataId) ||
          hasPhotoContainer ||
          (src.startsWith("blob:") && (img.naturalWidth === 0 || img.naturalWidth >= 120)) ||
          (src.startsWith("https://") &&
            ((img.naturalWidth >= 150 && img.naturalHeight >= 100) ||
              (img.naturalWidth === 0 && (img.width >= 100 || img.height >= 100))));

        if (!isZaloPhoto) continue;

        if (!photoUrls.includes(src)) {
          photoUrls.push(src);
        }
        if (!httpsImageUrl && src.startsWith("https://")) {
          httpsImageUrl = src;
        }
      }

      if (text || photoUrls.length > 0 || hasPhotoContainer) {
        results.push({
          domIdx,
          msgId,
          msgTimestampMs,
          sender: currentSender,
          hasExplicitSender: Boolean(explicitSender),
          time,
          text,
          imageUrl: httpsImageUrl,
          photoUrls,
          hasPhotoContainer,
        });
      }
    }
    return results;
  });
}

function isPhotoMessage(m) {
  return Boolean(m && ((Array.isArray(m.photoUrls) && m.photoUrls.length > 0) || m.hasPhotoContainer));
}

function isWithinPhotoWindow(a, b, maxGapMs = 15 * 60 * 1000) {
  if (!a?.msgTimestampMs || !b?.msgTimestampMs) return true;
  return Math.abs(a.msgTimestampMs - b.msgTimestampMs) <= maxGapMs;
}

/**
 * Gộp các tin nhắn text bị Zalo tự động tách đôi (VD: phần đầu bài tour + đoạn tiếp theo sau 1-2 giây cùng người gửi)
 * để vừa giữ nguyên nội dung đầy đủ, vừa không chặn bước ghép ảnh gửi ngay sau đó.
 */
function mergeSplitTourMessages(messages, cfg = null) {
  const list = Array.isArray(messages) ? messages : [];
  if (list.length === 0) return [];

  const merged = [];
  for (let i = 0; i < list.length; i++) {
    const cur = { ...list[i] };
    const curIsTour = cfg ? isTourPost(cur.text, cfg) : Boolean(cur.text && cur.text.length >= 60);

    if (cur.text && curIsTour && !isPhotoMessage(cur)) {
      while (i + 1 < list.length) {
        const next = list[i + 1];
        if (!next.text || isPhotoMessage(next)) break;
        if (next.sender !== cur.sender) break;
        if (cfg && (isTourPost(next.text, cfg) || isClosedMessage(next.text, cfg))) break;
        if (!isWithinPhotoWindow(cur, next, 3 * 60 * 1000)) break;
        // Chỉ gộp khi không có header người gửi mới, hoặc gửi liền nhau trong vòng 15 giây
        const veryClose =
          cur.msgTimestampMs && next.msgTimestampMs && Math.abs(next.msgTimestampMs - cur.msgTimestampMs) <= 15000;
        if (next.hasExplicitSender && !veryClose) break;

        cur.text = `${cur.text}\n${next.text}`;
        if (!cur.time && next.time) cur.time = next.time;
        i++;
      }
    }
    merged.push(cur);
  }
  return merged;
}

/**
 * Ghép ảnh có sẵn trong nhóm Zalo (cả album gộp lẫn nhiều ảnh gửi rời từng tấm) với bài đăng tour tương ứng của cùng người gửi:
 * - Tự gộp tin nhắn văn bản dài bị Zalo cắt đôi trước khi ghép ảnh.
 * - Quét tới 25 tin nhắn liền kề (cả ảnh gửi rời có header tên người gửi lặp lại, kể cả khung ảnh lazy-load).
 * - Không bị đứt mạch khi người gửi xen 1 dòng chú thích ngắn không phải bài tour mới (VD: "Em gửi thêm ảnh ạ").
 */
function attachAdjacentGroupPhotos(messages, cfg = null) {
  const claimed = new Set();
  const list = mergeSplitTourMessages(messages, cfg);
  const MAX_SCAN = 25;

  const isBoundaryText = (other, baseMsg) => {
    if (!other || !other.text) return false;
    if (other.sender !== baseMsg.sender) return true;
    if (cfg) {
      return isTourPost(other.text, cfg) || isClosedMessage(other.text, cfg);
    }
    // Khi gọi ở unit test không truyền cfg: mọi tin nhắn text không rỗng khác người gửi hoặc dài >= 20 ký tự đều là ranh giới bài khác
    return other.text.length >= 20;
  };

  return list.map((msg, i) => {
    if (!msg.text) {
      return { ...msg, attachedPhotoDomIdxs: [], attachedPhotoMsgIds: [], attachedPhotoUrls: [] };
    }

    const domIdxs = [];
    const msgIds = [];
    const urls = [];
    const addFrom = (idx) => {
      const m = list[idx];
      if (!isPhotoMessage(m)) return;
      if (typeof m.domIdx === "number" && !domIdxs.includes(m.domIdx)) {
        domIdxs.push(m.domIdx);
      }
      if (m.msgId && !msgIds.includes(m.msgId)) {
        msgIds.push(m.msgId);
      }
      for (const u of m.photoUrls || []) {
        if (u && !urls.includes(u)) urls.push(u);
      }
    };

    // 1. Ảnh nằm ngay trong cùng tin nhắn text
    addFrom(i);

    // 2. Ảnh gửi rời / album nằm ở các tin nhắn NGAY SAU bài text (cùng người gửi, trong vòng 15 phút)
    for (let j = i + 1; j < list.length && j <= i + MAX_SCAN; j++) {
      const next = list[j];
      if (next.sender !== msg.sender) break;
      if (!isWithinPhotoWindow(msg, next)) break;
      if (isBoundaryText(next, msg)) break;
      if (isPhotoMessage(next)) {
        addFrom(j);
        claimed.add(j);
      }
    }

    // 3. Nếu phía sau chưa có ảnh (hoặc người gửi gửi ảnh trước rồi mới paste text), kiểm tra các tin nhắn ảnh NGAY TRƯỚC bài text
    if (domIdxs.length === 0 && msgIds.length === 0) {
      const beforeIndices = [];
      for (let j = i - 1; j >= 0 && j >= i - MAX_SCAN; j--) {
        const prev = list[j];
        if (claimed.has(j)) break;
        if (prev.sender !== msg.sender) break;
        if (!isWithinPhotoWindow(msg, prev)) break;
        if (isBoundaryText(prev, msg)) break;
        if (isPhotoMessage(prev)) {
          beforeIndices.unshift(j);
        }
      }
      for (const j of beforeIndices) {
        addFrom(j);
        claimed.add(j);
      }
    }

    return {
      ...msg,
      attachedPhotoDomIdxs: domIdxs,
      attachedPhotoMsgIds: msgIds,
      attachedPhotoUrls: urls,
    };
  });
}

/**
 * Tải/copy trực tiếp các ảnh (kể cả ảnh gửi rời, ảnh lazy-load, blob: và https: CDN Zalo) từ DOM Zalo Web đang mở ra file cục bộ
 * để đăng thẳng lên TikTok Photo Mode.
 */
async function downloadZaloGroupPhotos(page, photoTargets, outDir, maxImages = 35) {
  const msgIds = Array.isArray(photoTargets)
    ? []
    : Array.isArray(photoTargets?.msgIds)
    ? photoTargets.msgIds.filter(Boolean)
    : [];
  const domIdxs = Array.isArray(photoTargets)
    ? photoTargets
    : Array.isArray(photoTargets?.domIdxs)
    ? photoTargets.domIdxs
    : [];

  if (msgIds.length === 0 && domIdxs.length === 0) return [];

  // Cuộn từng tin nhắn ảnh vào khung nhìn (ưu tiên định vị theo msgId cố định, dự phòng domIdx)
  // và đợi Zalo hoàn tất nạp các thẻ img.zimg-el bị lazy-load
  await page
    .evaluate(
      async ({ ids, indices }) => {
        const findEls = () => {
          const found = [];
          const seen = new Set();
          for (const id of ids) {
            const node = document.getElementById(id);
            const item = node ? node.closest(".chat-item") || node : null;
            if (item && !seen.has(item)) {
              seen.add(item);
              found.push(item);
            }
          }
          if (found.length === 0) {
            const items = document.querySelectorAll(".chat-item");
            for (const idx of indices) {
              const el = items[idx];
              if (el && !seen.has(el)) {
                seen.add(el);
                found.push(el);
              }
            }
          }
          return found;
        };

        const els = findEls();
        for (const el of els) {
          el.scrollIntoView({ block: "center" });
          // Chờ tối đa 2.4s cho mỗi khung ảnh lazy-load hiện ra img.zimg-el
          for (let w = 0; w < 8; w++) {
            const imgs = Array.from(el.querySelectorAll("img.zimg-el, [data-id*='Photo'] img"));
            const ready = imgs.some(
              (im) => im.src && !im.src.includes("iconlike") && (im.complete || im.src.startsWith("blob:"))
            );
            if (ready && w >= 1) break;
            await new Promise((r) => setTimeout(r, 300));
          }
        }
      },
      { ids: msgIds, indices: domIdxs }
    )
    .catch(() => {});

  await page.waitForTimeout(700);

  const extracted = await page
    .evaluate(
      async ({ ids, indices, limit }) => {
        const els = [];
        const seenEl = new Set();
        for (const id of ids) {
          const node = document.getElementById(id);
          const item = node ? node.closest(".chat-item") || node : null;
          if (item && !seenEl.has(item)) {
            seenEl.add(item);
            els.push(item);
          }
        }
        if (els.length === 0) {
          const items = document.querySelectorAll(".chat-item");
          for (const idx of indices) {
            const el = items[idx];
            if (el && !seenEl.has(el)) {
              seenEl.add(el);
              els.push(el);
            }
          }
        }

        const seenSrc = new Set();
        const dataUrls = [];
        const fallbackHttpsUrls = [];

        async function readImgAsDataUrl(img) {
          const src = img.src || "";
          if (!src) return null;

          // Cách 1: fetch trực tiếp (chuẩn cho blob:https://chat.zalo.me/...)
          try {
            const res = await fetch(src);
            if (res.ok) {
              const blob = await res.blob();
              if (blob.size >= 4096) {
                const dataUrl = await new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onloadend = () => resolve(reader.result);
                  reader.onerror = reject;
                  reader.readAsDataURL(blob);
                });
                if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
                  return dataUrl;
                }
              }
            }
          } catch {
            // thử fallback canvas hoặc tải bằng Playwright request bên ngoài
          }

          // Cách 2: vẽ ra canvas
          try {
            if (img.complete && img.naturalWidth >= 120 && img.naturalHeight >= 100) {
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              const ctx = canvas.getContext("2d");
              ctx.drawImage(img, 0, 0);
              return canvas.toDataURL("image/jpeg", 0.92);
            }
          } catch {
            // ignore tainted canvas
          }
          return null;
        }

        for (const el of els) {
          const imgs = Array.from(el.querySelectorAll("img"));
          for (const img of imgs) {
            if (dataUrls.length + fallbackHttpsUrls.length >= limit) break;
            const src = img.src || "";
            const cls = typeof img.className === "string" ? img.className : "";
            const dataId = img.closest("[data-id]")?.getAttribute("data-id") || "";
            if (
              !src ||
              seenSrc.has(src) ||
              src.includes("ava-talk") ||
              src.includes("avatar") ||
              src.includes("iconlike") ||
              src.includes("emoji") ||
              src.includes("res-zalo.zadn.vn/upload/media") ||
              cls.includes("a-child") ||
              cls.includes("react") ||
              cls.includes("emoji")
            ) {
              continue;
            }
            const isPhoto =
              cls.includes("zimg-el") ||
              /Photo|GrpPhoto/i.test(dataId) ||
              src.startsWith("blob:") ||
              (src.startsWith("https://") && (img.naturalWidth >= 150 || img.width >= 100));
            if (!isPhoto) continue;
            seenSrc.add(src);

            if (!img.complete) {
              await new Promise((r) => setTimeout(r, 500));
            }
            const dataUrl = await readImgAsDataUrl(img);
            if (dataUrl) {
              dataUrls.push(dataUrl);
            } else if (src.startsWith("https://")) {
              fallbackHttpsUrls.push(src);
            }
          }
        }
        return { dataUrls, fallbackHttpsUrls };
      },
      { ids: msgIds, indices: domIdxs, limit: maxImages }
    )
    .catch(() => ({ dataUrls: [], fallbackHttpsUrls: [] }));

  const dataUrls = Array.isArray(extracted?.dataUrls) ? extracted.dataUrls : [];
  const fallbackHttpsUrls = Array.isArray(extracted?.fallbackHttpsUrls) ? extracted.fallbackHttpsUrls : [];
  if (dataUrls.length === 0 && fallbackHttpsUrls.length === 0) return [];

  fs.mkdirSync(outDir, { recursive: true });
  const savedPaths = [];

  for (let i = 0; i < dataUrls.length && savedPaths.length < maxImages; i++) {
    const m = String(dataUrls[i] || "").match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
    if (!m) continue;
    const rawExt = m[1].toLowerCase();
    const ext = rawExt === "png" ? ".png" : rawExt === "webp" ? ".webp" : ".jpg";
    const buf = Buffer.from(m[2], "base64");
    if (buf.length < 4096) continue;
    const filePath = path.join(outDir, `photo-${String(savedPaths.length + 1).padStart(2, "0")}${ext}`);
    fs.writeFileSync(filePath, buf);
    savedPaths.push(filePath);
  }

  // Tải dự phòng các ảnh https:// Zalo CDN trực tiếp qua Playwright request (vượt hoàn toàn lỗi CORS của trình duyệt)
  for (const url of fallbackHttpsUrls) {
    if (savedPaths.length >= maxImages) break;
    try {
      const res = await page.context().request.get(url, { timeout: 15000 });
      if (!res.ok()) continue;
      const buf = await res.body();
      if (buf.length < 4096) continue;
      const ct = (res.headers()["content-type"] || "").toLowerCase();
      const ext = ct.includes("png") ? ".png" : ct.includes("webp") ? ".webp" : ".jpg";
      const filePath = path.join(outDir, `photo-${String(savedPaths.length + 1).padStart(2, "0")}${ext}`);
      fs.writeFileSync(filePath, buf);
      savedPaths.push(filePath);
    } catch {
      // skip failed https fallback
    }
  }

  return savedPaths;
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
  // Lần đầu bật TikTok auto-post: đánh dấu các tour cũ đã có là mốc nền để KHÔNG đăng lại hàng loạt tour cũ
  seedExistingToursIfNeeded(beforePrune, ROOT_DIR);
  const tiktokState = loadPostedState(ROOT_DIR);
  const tiktokEnabled = cfg.tiktok?.enabled !== false && !process.argv.includes("--no-tiktok");

  let tours = pruneExpiredTours(beforePrune, now.getTime());
  const deletedEvents = beforePrune
    .filter((b) => !tours.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));
  const initialCount = beforePrune.length;

  const groupTargets = await discoverTargetGroups(page, cfg);
  console.log(
    `[Zalo] Sẽ quét ${groupTargets.length} nhóm du lịch: ${groupTargets.join(" | ")}`
  );

  // Tải danh sách ID tour cũ đã từng lưu trong tour-log.json để không nạp lại vòng lặp các bài cũ đã bị đẩy ra khỏi giới hạn maxTours
  const historicalIds = new Set();
  const logPath = path.join(ROOT_DIR, "tour-log.json");
  if (fs.existsSync(logPath)) {
    try {
      const logRows = JSON.parse(fs.readFileSync(logPath, "utf8"));
      if (Array.isArray(logRows)) {
        for (const r of logRows) {
          if (r && r.id) historicalIds.add(r.id);
        }
      }
    } catch {
      // ignore corrupt log
    }
  }

  let newAdded = 0;
  const newlyDiscoveredForTikTok = [];

  for (const target of groupTargets) {
    try {
      // Đảm bảo bộ lọc thẻ "du lịch" được bật lại nếu trước đó dùng ô Search
      await ensureLabelFilterActive(page, cfg.zaloLabelName).catch(() => {});

      const openedGroupName = await openGroupByName(page, target);
      if (!openedGroupName) {
        console.log(`[Zalo] Không mở được nhóm "${target}".`);
        continue;
      }

      await scrollUpChatHistory(page, 4);
      const rawMessages = await extractGroupMessages(page);
      const messages = attachAdjacentGroupPhotos(rawMessages, cfg);
      console.log(
        `[Zalo] Nhóm "${openedGroupName}": đọc được ${messages.length} tin nhắn (cả cũ & mới).`
      );

      for (const msg of messages) {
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

        // 2. Nếu là bài đăng tour -> parse, kiểm tra còn hạn không, chống trùng, tạo ảnh bìa AI, tải ảnh nhóm
        if (isTourPost(msg.text, cfg)) {
          const baseParsed = parseTourMessage(
            {
              text: msg.text,
              imageUrl: msg.imageUrl || "",
              groupName: openedGroupName,
              senderName: msg.sender,
              postedTime: msg.time,
            },
            cfg,
            now
          );

          // Bỏ qua ngay nếu ngày khởi hành của bài cũ này đã qua
          const expMs = new Date(baseParsed.expiresAt).getTime();
          if (!Number.isNaN(expMs) && expMs < now.getTime()) {
            continue;
          }

          const dupIdx = findDuplicateTourIndex(tours, baseParsed);
          if (dupIdx === -1 && !historicalIds.has(baseParsed.id)) {
            let candidate = baseParsed;
            // Dùng Gemini AI biên tập lại tiêu đề/mô tả gọn đẹp
            if (loadApiKey() && cfg.enableAiPolish !== false) {
              candidate = await aiRewriteTour(candidate).catch(() => candidate);
            }

            // Tự động tạo ảnh bìa AI riêng theo prompt cấu hình sẵn (tool-config.json -> aiCover) để gắn lên Web Bio
            let aiCoverSource = "";
            if (cfg.aiCover?.enabled !== false) {
              const coverRes = await generateTourAICover(candidate, cfg).catch(() => null);
              if (coverRes && coverRes.ok && coverRes.relativePath) {
                candidate = {
                  ...candidate,
                  image: coverRes.relativePath,
                  aiCover: true,
                };
                aiCoverSource = coverRes.source || "AI";
              }
            }

            const enriched = await enrichTourMedia(candidate, true);
            tours.unshift(enriched);
            historicalIds.add(enriched.id);
            newAdded++;

            // Ngay khi phát hiện tour mới: copy/lưu luôn ảnh có sẵn trong nhóm (kể cả ảnh gửi rời & lazy-load)
            let groupPhotoFiles = [];
            let mediaDir = "";
            if (tiktokEnabled && !isAlreadyPostedToTikTok(enriched, tiktokState)) {
              const hasTargets =
                (msg.attachedPhotoMsgIds && msg.attachedPhotoMsgIds.length > 0) ||
                (msg.attachedPhotoDomIdxs && msg.attachedPhotoDomIdxs.length > 0);
              if (hasTargets) {
                mediaDir = path.join(TIKTOK_MEDIA_DIR, enriched.id);
                groupPhotoFiles = await downloadZaloGroupPhotos(
                  page,
                  { msgIds: msg.attachedPhotoMsgIds || [], domIdxs: msg.attachedPhotoDomIdxs || [] },
                  mediaDir,
                  cfg.tiktok?.maxImagesPerPost || 35
                );
              }
              newlyDiscoveredForTikTok.push({
                tour: enriched,
                rawText: msg.text,
                imagePaths: groupPhotoFiles,
                mediaDir,
              });
            }

            console.log(
              `  + [Tour mới] "${enriched.title}" | Giá: ${enriched.price} | Ảnh bìa AI: ${
                aiCoverSource || "catalog"
              } | Ảnh nhóm: ${groupPhotoFiles.length} | Tuyến: ${enriched.category.join(",")} | Hạn: ${enriched.expiresAt.slice(
                0,
                10
              )}`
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
        // Stage đầy đủ dữ liệu tour + kho ảnh bìa AI mới tạo + media-catalog.json để Web Bio hiển thị ngay không bị vỡ ảnh
        execSync("git add -- tours-data.js tours-data.json media-catalog.json assets/covers", {
          cwd: ROOT_DIR,
          stdio: "pipe",
        });
        const staged = execSync(
          "git diff --cached --name-only -- tours-data.js tours-data.json media-catalog.json assets/covers",
          {
            cwd: ROOT_DIR,
            encoding: "utf8",
          }
        ).trim();
        if (staged) {
          execSync('git commit -m "chore: auto sync Zalo tours"', { cwd: ROOT_DIR, stdio: "pipe" });
        }

        // Luôn kiểm tra xem còn commit nào chưa đẩy lên origin không (kể cả khi lần trước bị rớt mạng)
        const aheadCount = Number(
          execSync("git rev-list --count @{u}..HEAD", { cwd: ROOT_DIR, encoding: "utf8" }).trim() || "0"
        );
        if (aheadCount > 0) {
          try {
            execSync("git push", { cwd: ROOT_DIR, stdio: "pipe" });
          } catch {
            // Dự phòng nếu nhánh remote có commit mới -> rebase an toàn rồi push lại
            execSync("git pull --rebase --autostash", { cwd: ROOT_DIR, stdio: "pipe" });
            execSync("git push", { cwd: ROOT_DIR, stdio: "pipe" });
          }
          console.log(`[GitHub] Đã tự động đẩy ${aheadCount} bản cập nhật tour + ảnh bìa lên GitHub Pages!`);
        }
      }
    } catch (err) {
      const detail = err.stderr ? String(err.stderr).trim().slice(0, 240) : err.message;
      console.warn("[GitHub] Chưa thể tự động push:", detail);
    }
  }

  // Ngay sau khi tour mới đã được đẩy lên Web Bio -> tự động đăng ảnh + nội dung (đã đổi SĐT + "Chi tiết trong bio") lên TikTok @rose.rongruoi
  if (tiktokEnabled && newlyDiscoveredForTikTok.length > 0) {
    // Cập nhật tourCode mới nhất cho từng mục vừa thêm
    const codeMap = new Map(tours.map((t) => [t.id, t.tourCode]));
    for (const item of newlyDiscoveredForTikTok) {
      if (item.tour && codeMap.has(item.tour.id)) {
        item.tour.tourCode = codeMap.get(item.tour.id);
      }
    }
    try {
      const ttRes = await postToursBatchToTikTok(newlyDiscoveredForTikTok, cfg, {
        rootDir: ROOT_DIR,
        visible: process.argv.includes("--tiktok-visible"),
      });
      if (ttRes.posted > 0 || ttRes.failed > 0) {
        console.log(
          `[TikTok] Kết quả lô đăng bài: thành công ${ttRes.posted} | lỗi ${ttRes.failed} | bỏ qua ${ttRes.skipped}.`
        );
      }
    } catch (err) {
      console.warn("[TikTok] Lỗi khi chạy tự động đăng bài:", err.message);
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
  console.log(
    `- Tự động đăng TikTok: ${
      cfg.tiktok?.enabled !== false ? `BẬT (${cfg.tiktok?.handle || "@rose.rongruoi"} — đăng ảnh trực tiếp)` : "TẮT"
    }`
  );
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

if (require.main === module) {
  main().catch((err) => {
    console.error("[Fatal]", err);
    process.exit(1);
  });
}

module.exports = {
  mergeSplitTourMessages,
  attachAdjacentGroupPhotos,
  extractGroupMessages,
  downloadZaloGroupPhotos,
};
