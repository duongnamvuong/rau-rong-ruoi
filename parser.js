const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { formatDateVN, formatTimeVN } = require("./report-logger");

const DEFAULT_IMAGE =
  "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80";

function cleanSpaces(str) {
  return String(str || "")
    .normalize("NFKC")
    .replace(/\u00a0/g, " ");
}

/**
 * Thay thế toàn bộ SĐT Việt Nam và link Zalo trong nội dung sang số/Zalo mới.
 */
function replaceContacts(text, cfg) {
  if (!text) return "";
  let out = cleanSpaces(text);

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
  const lower = cleanSpaces(text).toLowerCase();
  // Tin nhắn đóng tour thường ngắn (< 260 ký tự); bài dài thường là bài giới thiệu tour mới kèm câu "nhanh tay kẻo hết chỗ"
  if (lower.length > 260) return false;
  return (cfg.closedKeywords || []).some((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * Kiểm tra tin nhắn có giống bài quảng cáo tour du lịch không.
 */
function isTourPost(text, cfg) {
  if (!text) return false;
  const norm = cleanSpaces(text).trim();
  if (norm.length < 40) return false;
  const lower = norm.toLowerCase();

  if ((cfg.ignoreKeywords || []).some((kw) => lower.includes(kw.toLowerCase()))) {
    return false;
  }

  const hits = (cfg.tourKeywords || []).filter((kw) =>
    lower.includes(kw.toLowerCase())
  );
  const hasPrice = /(?:#?\d{3,5}\s?k\b|\d{1,3}(?:[.,]\d{3}){2}|\d+(?:[.,]\d+)?\s?(?:tr|triệu|củ))/i.test(
    lower
  );

  return hits.length >= 2 || (hits.length >= 1 && hasPrice);
}

/**
 * Trích xuất ngày khởi hành / ngày hết hạn (VD: 25/12, 28/12/2026, 01/01, 15/02/2027).
 * Tự động suy luận năm tiếp theo cho các tour đầu năm mới (Tết Dương / Tết Âm) khi đang ở cuối năm,
 * và chọn ngày khởi hành MUỘN NHẤT trong bài đăng nhiều lịch khởi hành.
 */
function extractExpiryDate(text, defaultExpireDays = 7, now = new Date()) {
  const norm = cleanSpaces(text);
  // Loại bỏ các cụm dễ nhầm với ngày như "24/7", "24/24", "3/4 sao", "4/5*"
  const sanitized = norm
    .replace(/\b24\/(?:7|24)\b/g, " ")
    .replace(/\b[34]\/[45]\s*(?:\*|★|sao)\b/gi, " ");

  const allDatesRegex = /\b(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\b/g;
  const candidates = [];
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;

  for (const m of sanitized.matchAll(allDatesRegex)) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day < 1 || day > 31 || month < 1 || month > 12) continue;

    let year;
    if (m[3]) {
      year = Number(m[3]);
      if (year < 100) year += 2000;
    } else {
      year = nowYear;
      // Nếu hiện tại đang cuối năm (tháng 10-12) mà lịch tour ghi tháng 1-6 không kèm năm -> năm sau
      if (nowMonth >= 10 && month <= 6) {
        year = nowYear + 1;
      }
    }

    if (year < nowYear - 1 || year > nowYear + 2) continue;

    const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
    // Kiểm tra ngày hợp lệ thực sự (tránh 31/02 bị tràn sang tháng 3)
    if (dt.getMonth() !== month - 1 || dt.getDate() !== day) continue;

    const diffDays = (dt.getTime() - now.getTime()) / (24 * 3600 * 1000);
    if (diffDays >= -60 && diffDays <= 370) {
      candidates.push(dt);
    }
  }

  if (candidates.length > 0) {
    // Lấy ngày khởi hành xa nhất trong bài (vì 1 bài thường đăng chuỗi nhiều ngày khởi hành)
    candidates.sort((a, b) => b.getTime() - a.getTime());
    return candidates[0].toISOString();
  }

  const fallback = new Date(now.getTime() + defaultExpireDays * 24 * 60 * 60 * 1000);
  return fallback.toISOString();
}

function formatNormalizedPrice(raw) {
  const s = raw.replace(/^#/, "").trim();
  // Chuyển dạng "6290K" hoặc "3.590k" thành "6.290.000đ"
  const kMatch = s.match(/^(\d{1,2})[.,]?(\d{3})\s*k$/i);
  if (kMatch) {
    return `${Number(kMatch[1])}.${kMatch[2]}.000đ`;
  }
  const trMatch = s.match(/^(\d{1,2})[.,](\d{1,2})\s*(?:tr|triệu)$/i);
  if (trMatch) {
    const decimals = trMatch[2].padEnd(3, "0").slice(0, 3);
    return `${trMatch[1]}.${decimals}.000đ`;
  }
  const tr2Match = s.match(/^(\d{1,2})\s*(?:tr|triệu)\s*(\d{1,3})$/i);
  if (tr2Match) {
    const decimals = tr2Match[2].padEnd(3, "0").slice(0, 3);
    return `${tr2Match[1]}.${decimals}.000đ`;
  }
  if (/^\d{1,3}(?:[.,]\d{3}){2}$/.test(s)) {
    return s.replace(/,/g, ".") + "đ";
  }
  return s;
}

function extractPrice(text) {
  const norm = cleanSpaces(text)
    // Tránh lấy nhầm số tiền của "quà tặng trị giá...", "tặng gói...", "đặt cọc..."
    .replace(/(?:quà tặng|tặng ngay|tặng kèm|trị giá|đặt cọc|cọc chỉ)[^.\n]{0,40}?#?\d[\d.,\s]*(?:đ|vnđ|vnd|tr|triệu|k)\b/gi, " ");

  const patterns = [
    /#?\b\d{1,3}(?:[.,]\d{3}){2}\s*(?:đ|vnđ|vnd)?\b/i,
    /#?\b\d{1,2}[.,]?\d{3}\s*k\b/i,
    /#?\b(\d{1,2})[.,]?xxx\s*k\b/i,
    /\b\d{1,2}\s*(?:tr|triệu)\s*\d{1,3}\b/i,
    /\b\d{1,2}[.,]\d{1,2}\s*(?:tr|triệu)\b/i,
    /\b\d{3}\s*k\b/i,
  ];
  for (const re of patterns) {
    const m = norm.match(re);
    if (m) {
      if (/xxx/i.test(m[0])) {
        const d = m[0].replace(/^#/, "").match(/^\d{1,2}/)[0];
        return `Từ ${d}.xxx.000đ`;
      }
      return formatNormalizedPrice(m[0]);
    }
  }
  return "Liên hệ giá tốt";
}

function extractDuration(text) {
  const norm = cleanSpaces(text);
  const m = norm.match(/(?:^|\s|[(\[–\-])(\d+\s?n\s?\d+\s?đ|\d+\s?ngày\s?\d+\s?đêm|\d+\s?ngày)(?=\s|$|[.,)\]\-–])/i);
  return m
    ? m[1].toUpperCase().replace(/\s+/g, " ").replace(/(\d)\s*N\s*(\d)\s*Đ/, "$1N$2Đ")
    : "Lịch trình linh hoạt";
}

function detectCategoryAndLocation(text, groupName = "") {
  const lower = cleanSpaces(`${text}\n${groupName}`).toLowerCase();
  const categories = [];
  let location = "Việt Nam";

  // Ưu tiên khớp trong nội dung tin nhắn trước, sau đó mới xét tên nhóm
  const textLower = cleanSpaces(text).toLowerCase();

  const locMap = [
    // Tour Trung Quốc
    ["lệ giang", "Vân Nam", "china"],
    ["shangrila", "Vân Nam", "china"],
    ["đại lý", "Vân Nam", "china"],
    ["côn minh", "Vân Nam", "china"],
    ["kiệu tử", "Vân Nam", "china"],
    ["điền trì", "Vân Nam", "china"],
    ["hà khẩu", "Vân Nam", "china"],
    ["bình biên", "Vân Nam", "china"],
    ["kiến thủy", "Vân Nam", "china"],
    ["mông tự", "Vân Nam", "china"],
    ["vân nam", "Vân Nam", "china"],
    ["phượng hoàng", "Trung Quốc", "china"],
    ["trương gia giới", "Trung Quốc", "china"],
    ["cửu trại câu", "Trung Quốc", "china"],
    ["thành đô", "Trung Quốc", "china"],
    ["trùng khánh", "Trung Quốc", "china"],
    ["bắc kinh", "Trung Quốc", "china"],
    ["thượng hải", "Trung Quốc", "china"],
    ["hàng châu", "Trung Quốc", "china"],
    ["tô châu", "Trung Quốc", "china"],
    ["ô trấn", "Trung Quốc", "china"],
    ["cáp nhĩ tân", "Trung Quốc", "china"],
    ["tuyết hương", "Trung Quốc", "china"],
    ["quảng châu", "Trung Quốc", "china"],
    ["thâm quyến", "Trung Quốc", "china"],
    ["nam ninh", "Trung Quốc", "china"],
    ["quế lâm", "Trung Quốc", "china"],
    ["hải nam", "Trung Quốc", "china"],
    ["tam á", "Trung Quốc", "china"],
    ["tân cương", "Trung Quốc", "china"],
    ["nội mông", "Trung Quốc", "china"],
    ["bằng tường", "Trung Quốc", "china"],
    ["thái bình cổ trấn", "Trung Quốc", "china"],
    ["nghi xương", "Trung Quốc", "china"],
    ["giang nam", "Trung Quốc", "china"],
    ["trung quốc", "Trung Quốc", "china"],

    // Tour Châu Âu (tránh dùng từ đơn ngắn như "áo", "nga", "bỉ" dễ trùng chữ tiếng Việt như "báo", "ngay", "đảo")
    ["châu âu", "Châu Âu", "europe"],
    ["schengen", "Châu Âu", "europe"],
    ["tây âu", "Châu Âu", "europe"],
    ["đông âu", "Châu Âu", "europe"],
    ["bắc âu", "Châu Âu", "europe"],
    ["nam âu", "Châu Âu", "europe"],
    ["paris", "Châu Âu", "europe"],
    ["pháp -", "Châu Âu", "europe"],
    ["- pháp", "Châu Âu", "europe"],
    ["nước pháp", "Châu Âu", "europe"],
    ["thụy sĩ", "Châu Âu", "europe"],
    ["thuỵ sĩ", "Châu Âu", "europe"],
    ["thụy sỹ", "Châu Âu", "europe"],
    ["venice", "Châu Âu", "europe"],
    ["rome", "Châu Âu", "europe"],
    ["milan", "Châu Âu", "europe"],
    ["frankfurt", "Châu Âu", "europe"],
    ["munich", "Châu Âu", "europe"],
    ["nước đức", "Châu Âu", "europe"],
    ["hà lan", "Châu Âu", "europe"],
    ["amsterdam", "Châu Âu", "europe"],
    ["vienna", "Châu Âu", "europe"],
    ["prague", "Châu Âu", "europe"],
    ["budapest", "Châu Âu", "europe"],
    ["hungary", "Châu Âu", "europe"],
    ["tây ban nha", "Châu Âu", "europe"],
    ["bồ đào nha", "Châu Âu", "europe"],
    ["anh quốc", "Châu Âu", "europe"],
    ["london", "Châu Âu", "europe"],
    ["hy lạp", "Châu Âu", "europe"],
    ["santorini", "Châu Âu", "europe"],
    ["nước nga", "Châu Âu", "europe"],
    ["moscow", "Châu Âu", "europe"],

    // Tour Trong Nước
    ["phú quốc", "Phú Quốc", "domestic"],
    ["tam đảo", "Tam Đảo", "domestic"],
    ["vĩnh phúc", "Tam Đảo", "domestic"],
    ["đà nẵng", "Đà Nẵng", "domestic"],
    ["hội an", "Đà Nẵng", "domestic"],
    ["bà nà", "Đà Nẵng", "domestic"],
    ["nha trang", "Nha Trang", "domestic"],
    ["cam ranh", "Nha Trang", "domestic"],
    ["quy nhơn", "Quy Nhơn", "domestic"],
    ["phú yên", "Phú Yên", "domestic"],
    ["hạ long", "Hạ Long", "domestic"],
    ["cát bà", "Hạ Long", "domestic"],
    ["yên tử", "Hạ Long", "domestic"],
    ["côn đảo", "Côn Đảo", "domestic"],
    ["sapa", "Sapa", "domestic"],
    ["sa pa", "Sapa", "domestic"],
    ["fansipan", "Sapa", "domestic"],
    ["đà lạt", "Đà Lạt", "domestic"],
    ["hà giang", "Hà Giang", "domestic"],
    ["cao bằng", "Hà Giang", "domestic"],
    ["bản giốc", "Hà Giang", "domestic"],
    ["ba bể", "Hà Giang", "domestic"],
    ["mộc châu", "Mộc Châu", "domestic"],
    ["tà xùa", "Tà Xùa", "domestic"],
    ["điện biên", "Tây Bắc", "domestic"],
    ["mai châu", "Tây Bắc", "domestic"],
    ["ninh bình", "Ninh Bình", "domestic"],
    ["tràng an", "Ninh Bình", "domestic"],
    ["bái đính", "Ninh Bình", "domestic"],
    ["tam chúc", "Ninh Bình", "domestic"],
    ["huế", "Huế", "domestic"],
    ["quảng bình", "Quảng Bình", "domestic"],
    ["phong nha", "Quảng Bình", "domestic"],
    ["mũi né", "Phan Thiết", "domestic"],
    ["phan thiết", "Phan Thiết", "domestic"],
    ["tây nguyên", "Tây Nguyên", "domestic"],
    ["măng đen", "Tây Nguyên", "domestic"],
    ["buôn ma thuột", "Tây Nguyên", "domestic"],
    ["miền tây", "Miền Tây", "domestic"],
    ["cần thơ", "Miền Tây", "domestic"],

    // Quốc tế khác
    ["thái lan", "Thái Lan", "international"],
    ["bangkok", "Thái Lan", "international"],
    ["pattaya", "Thái Lan", "international"],
    ["phuket", "Thái Lan", "international"],
    ["chiang mai", "Thái Lan", "international"],
    ["hàn quốc", "Hàn Quốc", "international"],
    ["kim chi", "Hàn Quốc", "international"],
    ["seoul", "Hàn Quốc", "international"],
    ["jeju", "Hàn Quốc", "international"],
    ["busan", "Hàn Quốc", "international"],
    ["nhật bản", "Nhật Bản", "international"],
    ["mặt trời mọc", "Nhật Bản", "international"],
    ["tokyo", "Nhật Bản", "international"],
    ["osaka", "Nhật Bản", "international"],
    ["phú sĩ", "Nhật Bản", "international"],
    ["đài loan", "Đài Loan", "international"],
    ["đài bắc", "Đài Loan", "international"],
    ["đài trung", "Đài Loan", "international"],
    ["cao hùng", "Đài Loan", "international"],
    ["singapore", "Singapore", "international"],
    ["malaysia", "Malaysia", "international"],
    ["bali", "Bali", "international"],
    ["dubai", "Dubai", "international"],
    ["thổ nhĩ kỳ", "Thổ Nhĩ Kỳ", "international"],
    ["thảm bay", "Thổ Nhĩ Kỳ", "international"],
    ["châu úc", "Úc", "international"],
    ["nước úc", "Úc", "international"],
    ["sydney", "Úc", "international"],
    ["melbourne", "Úc", "international"],
    ["ai cập", "Ai Cập", "international"],
    ["ấn độ", "Ấn Độ", "international"],
    ["viêng chăn", "Lào", "international"],
    ["luang prabang", "Lào", "international"],
    ["campuchia", "Campuchia", "international"],
  ];

  for (const [kw, label, cat] of locMap) {
    if (textLower.includes(kw)) {
      location = label;
      categories.push(cat);
      return { location, category: categories };
    }
  }

  for (const [kw, label, cat] of locMap) {
    if (lower.includes(kw)) {
      location = label;
      categories.push(cat);
      return { location, category: categories };
    }
  }

  return { location: "Việt Nam", category: ["domestic"] };
}

function pickCleanTitle(lines) {
  for (const line of lines) {
    const stripped = line.replace(/^[\W_]+/, "").trim();
    if (stripped.length >= 12) {
      return line.replace(/#/g, "").trim().slice(0, 95);
    }
  }
  return (lines[0] || "Ưu đãi du lịch mới").replace(/#/g, "").trim().slice(0, 95);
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

  const title = pickCleanTitle(lines);
  const highlights = lines
    .slice(1)
    .map((l) => l.replace(/^(?:[-•*+✓✔]|👉|🔥|✈️|📍|🎯|💎|🌟|✨)+\s*/u, "").trim())
    .filter((l) => l.length >= 10 && l !== title)
    .slice(0, 4);

  if (highlights.length === 0) {
    highlights.push(`Liên hệ Zalo/Hotline giữ chỗ: ${cfg.contactPhoneDisplay}`);
  }

  const { location, category } = detectCategoryAndLocation(cleanedText, groupName);
  const expiresAt = extractExpiryDate(cleanedText, cfg.defaultExpireDays, now);
  const hash = crypto
    .createHash("md5")
    .update(messageId || `${normalizeForDedup(location)}:${normalizeForDedup(title)}`)
    .digest("hex")
    .slice(0, 10);

  const tag = /giờ chót|xả|sale|giảm/i.test(cleanedText) ? "GIỜ CHÓT" : "MỚI CẬP NHẬT";

  return {
    id: `zalo-${hash}`,
    title,
    location,
    duration: extractDuration(cleanedText),
    category,
    tag,
    rating: "4.9",
    oldPrice: "",
    price: extractPrice(cleanedText),
    image: imageUrl || "",
    highlights,
    description: `${cleanedText.slice(0, 260)}${cleanedText.length > 260 ? "..." : ""}`,
    sourceGroup: cleanSpaces(groupName) || "Nhóm Du lịch",
    senderName: cleanSpaces(senderName).split(/\r?\n/).pop().trim() || "Đối tác Du lịch",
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
  const lower = cleanSpaces(closedText).toLowerCase();
  return (tours || []).filter((t) => {
    const locMatch = t.location && lower.includes(t.location.toLowerCase());
    const titleWords = (t.title || "")
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    const wordHits = titleWords.filter((w) => lower.includes(w)).length;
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

function normalizeForDedup(str) {
  return cleanSpaces(str)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Kiểm tra tour mới có trùng với tour nào đang có (kể cả khác nhóm Zalo) không.
 */
function findDuplicateTourIndex(tours, candidate) {
  const candTitle = normalizeForDedup(candidate.title).slice(0, 48);
  const candKey = `${normalizeForDedup(candidate.location)}|${normalizeForDedup(
    candidate.duration
  )}|${normalizeForDedup(candidate.price)}`;

  return (tours || []).findIndex((t) => {
    if (t.id === candidate.id) return true;
    const tTitle = normalizeForDedup(t.title).slice(0, 48);
    if (candTitle.length >= 16 && tTitle === candTitle) return true;
    const tKey = `${normalizeForDedup(t.location)}|${normalizeForDedup(
      t.duration
    )}|${normalizeForDedup(t.price)}`;
    if (
      candidate.price !== "Liên hệ giá tốt" &&
      candidate.duration !== "Lịch trình linh hoạt" &&
      tKey === candKey
    ) {
      return true;
    }
    return false;
  });
}

module.exports = {
  cleanSpaces,
  replaceContacts,
  isClosedMessage,
  isTourPost,
  extractExpiryDate,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  findDuplicateTourIndex,
  syncToursToWeb,
  loadExistingTours,
};
