const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { formatDateVN, formatTimeVN } = require("./report-logger");

const DEFAULT_IMAGE =
  "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80";

/**
 * Thay thế toàn bộ SĐT Việt Nam và link Zalo trong nội dung sang số/Zalo mới.
 */
function replaceContacts(text, cfg) {
  if (!text) return "";
  let out = String(text);

  // 1. Tạm giữ chỗ các link Zalo (zalo.me/..., chat.zalo.me/...) để không bị regex SĐT chèn dấu cách
  const ZALO_TOKEN = "__AUTO_TRAVEL_ZALO_URL__";
  out = out.replace(
    /(?:https?:\/\/)?(?:chat\.)?zalo\.me\/[a-zA-Z0-9._-]+/gi,
    ZALO_TOKEN
  );

  // 2. Thay số điện thoại Việt Nam (03x, 05x, 07x, 08x, 09x, +84...)
  out = out.replace(
    /(?:\+?84[\s.\-]*|0)(?:3|5|7|8|9)(?:[\s.\-]*\d){8}\b/g,
    cfg.contactPhoneDisplay
  );

  // 3. Khôi phục link Zalo mới
  out = out.replaceAll(ZALO_TOKEN, cfg.zaloUrl);

  return out;
}

/**
 * Kiểm tra xem tin nhắn có phải thông báo đóng tour / hết chỗ hay không.
 */
function isClosedMessage(text, cfg) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return (cfg.closedKeywords || []).some((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * Kiểm tra tin nhắn có giống bài quảng cáo tour du lịch không.
 */
function isTourPost(text, cfg) {
  if (!text || text.trim().length < 25) return false;
  const lower = text.toLowerCase();
  const hits = (cfg.tourKeywords || []).filter((kw) =>
    lower.includes(kw.toLowerCase())
  );
  return hits.length >= 2;
}

/**
 * Trích xuất ngày khởi hành / ngày hết hạn (VD: 25/12, 28/12/2026, 30-12).
 * Nếu không tìm thấy ngày trong bài, mặc định hết hạn sau defaultExpireDays ngày.
 */
function extractExpiryDate(text, defaultExpireDays = 7, now = new Date()) {
  const dateRegex =
    /(?:khởi hành|kh|ngày|đi|date|hạn|đến)\s*[:\-]?\s*(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?/i;
  const fallbackRegex = /\b(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\b/;

  const match = text.match(dateRegex) || text.match(fallbackRegex);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    let year = match[3] ? Number(match[3]) : now.getFullYear();
    if (year < 100) year += 2000;

    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const candidate = new Date(year, month - 1, day, 23, 59, 59, 999);
      if (!Number.isNaN(candidate.getTime())) {
        return candidate.toISOString();
      }
    }
  }

  const fallback = new Date(now.getTime() + defaultExpireDays * 24 * 60 * 60 * 1000);
  return fallback.toISOString();
}

function extractPrice(text) {
  const m = text.match(
    /(\d{1,3}(?:[.,]\d{3})+(?:\s?(?:đ|vnđ|vnd))?|\d+(?:[.,]\d+)?\s?(?:tr|triệu|k)\d*)/i
  );
  return m ? m[0].trim() : "Liên hệ giá tốt";
}

function extractDuration(text) {
  const m = text.match(/(\d+\s?n\s?\d+\s?đ|\d+\s?ngày\s?\d+\s?đêm)/i);
  return m ? m[0].toUpperCase() : "Lịch trình linh hoạt";
}

function detectCategoryAndLocation(text, groupName = "") {
  const lower = `${text} ${groupName}`.toLowerCase();
  const categories = [];
  let location = "Việt Nam";

  const locMap = [
    // Tour Trung Quốc
    ["vân nam", "Vân Nam", "china"],
    ["lệ giang", "Vân Nam", "china"],
    ["côn minh", "Vân Nam", "china"],
    ["đại lý", "Vân Nam", "china"],
    ["shangrila", "Vân Nam", "china"],
    ["hà khẩu", "Trung Quốc", "china"],
    ["bình biên", "Trung Quốc", "china"],
    ["phượng hoàng", "Trung Quốc", "china"],
    ["trương gia giới", "Trung Quốc", "china"],
    ["bắc kinh", "Trung Quốc", "china"],
    ["thượng hải", "Trung Quốc", "china"],
    ["hàng châu", "Trung Quốc", "china"],
    ["tô châu", "Trung Quốc", "china"],
    ["cửu trại câu", "Trung Quốc", "china"],
    ["thành đô", "Trung Quốc", "china"],
    ["trùng khánh", "Trung Quốc", "china"],
    ["trung quốc", "Trung Quốc", "china"],

    // Tour Châu Âu
    ["châu âu", "Châu Âu", "europe"],
    ["schengen", "Châu Âu", "europe"],
    ["tây âu", "Châu Âu", "europe"],
    ["đông âu", "Châu Âu", "europe"],
    ["bắc âu", "Châu Âu", "europe"],
    ["paris", "Châu Âu", "europe"],
    ["pháp", "Châu Âu", "europe"],
    ["thụy sĩ", "Châu Âu", "europe"],
    ["thuỵ sĩ", "Châu Âu", "europe"],
    ["venice", "Châu Âu", "europe"],
    ["rome", "Châu Âu", "europe"],
    ["milan", "Châu Âu", "europe"],
    ["đức", "Châu Âu", "europe"],
    ["hà lan", "Châu Âu", "europe"],
    ["tây ban nha", "Châu Âu", "europe"],
    ["anh quốc", "Châu Âu", "europe"],
    ["london", "Châu Âu", "europe"],

    // Tour Trong Nước
    ["phú quốc", "Phú Quốc", "domestic"],
    ["đà nẵng", "Đà Nẵng", "domestic"],
    ["hội an", "Đà Nẵng", "domestic"],
    ["nha trang", "Nha Trang", "domestic"],
    ["quy nhơn", "Quy Nhơn", "domestic"],
    ["phú yên", "Phú Yên", "domestic"],
    ["hạ long", "Hạ Long", "domestic"],
    ["côn đảo", "Côn Đảo", "domestic"],
    ["sapa", "Sapa", "domestic"],
    ["đà lạt", "Đà Lạt", "domestic"],
    ["hà giang", "Hà Giang", "domestic"],
    ["mộc châu", "Mộc Châu", "domestic"],
    ["tà xùa", "Tà Xùa", "domestic"],
    ["ninh bình", "Ninh Bình", "domestic"],
    ["miền tây", "Miền Tây", "domestic"],
    ["nội địa", "Việt Nam", "domestic"],

    // Quốc tế khác
    ["thái lan", "Thái Lan", "international"],
    ["hàn quốc", "Hàn Quốc", "international"],
    ["nhật bản", "Nhật Bản", "international"],
    ["singapore", "Singapore", "international"],
    ["bali", "Bali", "international"],
  ];

  for (const [kw, label, cat] of locMap) {
    if (lower.includes(kw)) {
      location = label;
      if (!categories.includes(cat)) categories.push(cat);
      break;
    }
  }

  if (categories.length === 0) categories.push("domestic");
  return { location, category: categories };
}

/**
 * Chuyển đổi tin nhắn Zalo thành object Tour chuẩn cho Web Bio.
 */
function parseTourMessage(
  { text, imageUrl, groupName = "", senderName = "", postedTime = "", messageId = "" },
  cfg,
  now = new Date()
) {
  const cleanedText = replaceContacts(text, cfg).trim();
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const title = (lines[0] || "Ưu đãi du lịch mới").slice(0, 95);
  const highlights = lines.slice(1, 5).map((l) => l.replace(/^[-•*+✓👉🔥✈️]+\s*/, ""));
  if (highlights.length === 0) {
    highlights.push(`Liên hệ Zalo/Hotline: ${cfg.contactPhoneDisplay}`);
  }

  const { location, category } = detectCategoryAndLocation(cleanedText, groupName);
  const expiresAt = extractExpiryDate(cleanedText, cfg.defaultExpireDays, now);
  const hash = crypto
    .createHash("md5")
    .update(messageId || `${groupName}:${title}`)
    .digest("hex")
    .slice(0, 10);

  return {
    id: `zalo-${hash}`,
    title,
    location,
    duration: extractDuration(cleanedText),
    category,
    tag: "MỚI CẬP NHẬT",
    rating: "4.9",
    oldPrice: "",
    price: extractPrice(cleanedText),
    image: imageUrl || DEFAULT_IMAGE,
    highlights,
    description: `${cleanedText.slice(0, 220)}${cleanedText.length > 220 ? "..." : ""}`,
    sourceGroup: groupName || "Nhóm Du lịch",
    senderName: senderName || "Thành viên nhóm",
    postedDate: formatDateVN(now),
    postedTime: postedTime || formatTimeVN(now),
    contactPhone: cfg.contactPhoneDisplay,
    zaloUrl: cfg.zaloUrl,
    status: "active",
    createdAt: now.toISOString(),
    expiresAt,
  };
}

/**
 * Tự động xóa các tour đã hết hạn hoặc đã đóng.
 */
function pruneExpiredTours(tours, nowMs = Date.now()) {
  return (tours || []).filter((t) => {
    if (t.status === "closed" || t.status === "expired") return false;
    if (t.expiresAt) {
      const exp = new Date(t.expiresAt).getTime();
      if (!Number.isNaN(exp) && exp < nowMs) return false;
    }
    return true;
  });
}

/**
 * Gỡ bỏ tour khi phát hiện tin nhắn báo hết chỗ / đóng tour trong nhóm.
 */
function removeClosedToursByMessage(tours, closedText) {
  const lower = closedText.toLowerCase();
  return (tours || []).filter((t) => {
    const locMatch = t.location && lower.includes(t.location.toLowerCase());
    const titleWords = (t.title || "")
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    const wordHits = titleWords.filter((w) => lower.includes(w)).length;
    // Nếu tin nhắn báo đóng khớp địa điểm hoặc >= 2 từ khóa tiêu đề thì xóa tour đó
    if (locMatch || wordHits >= 2) return false;
    return true;
  });
}

/**
 * Ghi danh sách tour ra tours-data.json và tours-data.js cho Web Bio.
 */
function syncToursToWeb(tours, outputDir) {
  const jsonPath = path.join(outputDir, "tours-data.json");
  const jsPath = path.join(outputDir, "tours-data.js");

  fs.writeFileSync(jsonPath, JSON.stringify(tours, null, 2), "utf8");
  const jsContent = `// Tự động đồng bộ lúc ${new Date().toLocaleString("vi-VN")}\nwindow.AUTO_TOURS = ${JSON.stringify(
    tours,
    null,
    2
  )};\n`;
  fs.writeFileSync(jsPath, jsContent, "utf8");
}

function loadExistingTours(outputDir) {
  const jsonPath = path.join(outputDir, "tours-data.json");
  if (!fs.existsSync(jsonPath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

module.exports = {
  replaceContacts,
  isClosedMessage,
  isTourPost,
  extractExpiryDate,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  syncToursToWeb,
  loadExistingTours,
};
