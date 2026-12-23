const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { formatDateVN, formatTimeVN } = require("./report-logger");
const { rewriteTourPresentation } = require("./tour-rewriter");

function cleanSpaces(str) {
  return String(str || "")
    .normalize("NFKC")
    .replace(/\u00a0/g, " ");
}

/**
 * Thay thế toàn bộ SĐT Việt Nam và link Zalo (kể cả zalo.me/g/...) sang số/Zalo mới,
 * đồng thời dọn bỏ phần chữ ký nội bộ CTV/đại lý gốc ở cuối bài.
 */
function replaceContacts(text, cfg) {
  if (!text) return "";
  let out = cleanSpaces(text);

  // 1. Tạm giữ chỗ các link Zalo (zalo.me/g/..., zalo.me/..., chat.zalo.me/...)
  const ZALO_TOKEN = "__AUTO_TRAVEL_ZALO_URL__";
  out = out.replace(
    /(?:https?:\/\/)?(?:chat\.)?zalo\.me\/(?:g\/)?[a-zA-Z0-9._/-]+/gi,
    ZALO_TOKEN
  );

  // 2. Thay số điện thoại Việt Nam (03x, 05x, 07x, 08x, 09x, +84...) kể cả khi dính liền chữ/dấu ngoặc
  out = out.replace(
    /(?<!\d)(?:\+?84[\s.\-]*|0)(?:3|5|7|8|9)(?:[\s.\-]*\d){8}(?!\d)/g,
    cfg.contactPhoneDisplay
  );

  // 3. Khôi phục link Zalo mới
  out = out.replaceAll(ZALO_TOKEN, cfg.zaloUrl);

  return out;
}

/**
 * Cắt bỏ phần chân trang quảng cáo nội bộ CTV / tên công ty đối tác ở cuối bài đăng
 * để khách xem trên Bio Rose Rong Ruổi chỉ thấy nội dung hành trình sạch đẹp.
 */
function stripAgencyFooter(text) {
  const lines = cleanSpaces(text).split(/\r?\n/);
  const cleaned = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const lower = line.toLowerCase();

    // Bỏ qua các dòng link nhóm CTV spam, bảng giá CTV, trụ sở đại lý gốc
    if (
      /nhóm spam|commit ctv|bảng giá sản phẩm commit|công ty tnhh|vì cuộc sống là trải nghiệm|^hanoi\s*skytours?$|^✈️\s*hanoi\s*sky\s*tours?|^chuyên tour trọn gói|^(?:📌\s*)?thông tin liên hệ\s*:?$/i.test(
        lower
      )
    ) {
      continue;
    }
    if (/^(?:☎️|☎|📞|📩)?\s*(?:liên hệ|hotline|mr\.?\s|ms\.?\s).*0936\s*806\s*488/iu.test(line)) {
      continue;
    }
    if (/^(?:📍\s*)?(?:vp\s*hn|vp\s*hcm|trụ sở hà nội|văn phòng tp\.?hcm)\s*:/i.test(lower)) {
      continue;
    }
    // Bỏ dòng phân cách thuần icon cỏ/hoa ở chân chữ ký
    if (/^[🌱🍀🌸\-=_*~🌿\s]{8,}$/u.test(line)) {
      continue;
    }
    cleaned.push(rawLine);
  }

  return cleaned.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Kiểm tra xem tin nhắn có phải thông báo đóng tour / hết chỗ hay không.
 */
function isClosedMessage(text, cfg) {
  if (!text) return false;
  const lower = cleanSpaces(text).toLowerCase();
  if (lower.length > 260) return false;
  return (cfg.closedKeywords || []).some((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * Nhận diện bài đăng thanh lý / săn vé máy bay, thanh lý phòng khách sạn / resort / voucher, hoặc combo vé + resort.
 */
function detectFlightHotelDeal(text) {
  const norm = cleanSpaces(text);
  const lower = norm.toLowerCase();
  const isGuidedTour =
    /\b(?:tour\s+(?:trọn\s*gói|du\s*lịch|ghép|tết|trung\s*quốc|châu\s*âu|nhật|hàn|đài|thái|vân\s*nam|cửu\s*trại|lệ\s*giang|bắc\s*kinh|thượng\s*hải|hà\s*giang|sapa|miền\s*tây)|hướng\s*dẫn\s*viên|hdv|no\s*shop(?:ping)?|cổ\s*trấn|trượt\s*tuyết|săn\s*tuyết)\b/i.test(
      lower
    );
  const hasLiquidationWord =
    /(?:^|[^\p{L}\d])(?:thanh\s*lý|pass(?:\s*lại)?|nhượng(?:\s*lại)?|xả(?:\s*gấp|\s*kho|\s*lỗ|\s*vé|\s*phòng)?)(?=$|[^\p{L}\d])/iu.test(
      lower
    );

  const isFlightLiquidation =
    /(?:thanh\s*lý|pass(?:\s*lại)?|nhượng(?:\s*lại)?|xả(?:\s*gấp|\s*kho|\s*lỗ)?|quỹ|săn|bán\s*gấp)\s*(?:gấp\s*)?(?:\d+\s*)?(?:cặp\s*|đôi\s*|suất\s*|slot\s*)?vé(?:\s*máy\s*bay|\s*bay|\s*khứ\s*hồi|\s*1\s*chiều|\s*một\s*chiều|\s*seri|\s*đoàn|\s*lẻ|\s*chặng)?/i.test(
      lower
    ) ||
    /(?:vé\s*máy\s*bay|vé\s*khứ\s*hồi|vé\s*1\s*chiều|vé\s*một\s*chiều|vé\s*seri|vé\s*bay).{0,35}(?:thanh\s*lý|pass(?:\s*lại)?|nhượng(?:\s*lại)?|xả)/i.test(
      lower
    ) ||
    /#(?:quyvemaybay|vemaybay|sanve|thanhlyve)/i.test(lower) ||
    (/(?:vé\s*máy\s*bay|vé\s*khứ\s*hồi|vé\s*1\s*chiều|vé\s*seri|chặng\s*bay|quỹ\s*vé)/i.test(lower) &&
      !isGuidedTour &&
      !/\b\d+\s*n\s*\d+\s*[đd]\b/i.test(lower));

  const isHotelLiquidation =
    /(?:thanh\s*lý|pass(?:\s*lại)?|nhượng(?:\s*lại)?|xả(?:\s*gấp|\s*kho|\s*lỗ)?|quỹ|bán\s*gấp)\s*(?:gấp\s*)?(?:\d+\s*)?(?:căn\s*|suất\s*|đêm\s*|voucher\s*)?(?:phòng|khách\s*sạn|ks\b|resort|villa|homestay|hạng\s*phòng|voucher\s*(?:phòng|nghỉ\s*dưỡng|khách\s*sạn|resort))/i.test(
      lower
    ) ||
    /(?:phòng\s*khách\s*sạn|hạng\s*phòng|khách\s*sạn|resort|villa|homestay|voucher\s*(?:nghỉ\s*dưỡng|khách\s*sạn|resort|phòng)).{0,35}(?:thanh\s*lý|pass(?:\s*lại)?|nhượng(?:\s*lại)?|xả)/i.test(
      lower
    ) ||
    (/(?:phòng\/đêm|khách\/đêm|hạng\s*phòng|lên\s*kệ\s*\d+\s*voucher|voucher\s*(?:nghỉ\s*dưỡng|phòng|resort|khách\s*sạn)|không\s*phụ\s*thu\s*cuối\s*tuần)/i.test(
      lower
    ) &&
      !isGuidedTour) ||
    (/(?:khách\s*sạn\s*\d\s*(?:\*|⭐|★|sao)|resort|villa|homestay|mgallery|centara|venus\s*tam\s*đảo|vinpearl|flamingo|flc|intercontinental|sheraton|marriott|novotel|pullman|melia|wyndham|radisson|premier|fusion)/i.test(
      lower
    ) &&
      /(?:buffet\s*sáng|bể\s*bơi|hồ\s*bơi|check[\s-]*in|phụ\s*thu|phòng\/đêm|khách\/đêm)/i.test(lower) &&
      !isGuidedTour &&
      !/\b(?:tour|khởi\s*hành|lịch\s*trình|bay\s*thẳng|tàu\s*cao\s*tốc)\b/i.test(lower));

  const headLower = lower.slice(0, 260);
  const isComboDeal =
    (isFlightLiquidation && isHotelLiquidation) ||
    /\bcombo\s*(?:vé\s*máy\s*bay|nghỉ\s*dưỡng|resort|khách\s*sạn|phòng|du\s*lịch|bay|\d+\s*n\s*\d+\s*[đd]|phú\s*quốc|đà\s*nẵng|nha\s*trang|đà\s*lạt|quy\s*nhơn|côn\s*đảo|hạ\s*long|sapa|tam\s*đảo|vân\s*đồn|yên\s*tử|cát\s*bà|vũng\s*tàu|hồ\s*tràm|mũi\s*né|phan\s*thiết)/i.test(
      headLower
    );

  if (isComboDeal) {
    return {
      isDeal: true,
      dealType: "combo",
      isLiquidation: hasLiquidationWord,
      tag: hasLiquidationWord ? "THANH LÝ COMBO" : "COMBO VÉ + RESORT",
    };
  }
  if (isFlightLiquidation) {
    return {
      isDeal: true,
      dealType: "flight",
      isLiquidation: hasLiquidationWord,
      tag: hasLiquidationWord ? "THANH LÝ VÉ BAY" : "SĂN VÉ MÁY BAY",
    };
  }
  if (isHotelLiquidation) {
    return {
      isDeal: true,
      dealType: "hotel",
      isLiquidation: hasLiquidationWord,
      tag: hasLiquidationWord ? "THANH LÝ PHÒNG" : "VOUCHER RESORT",
    };
  }
  return { isDeal: false, dealType: "", isLiquidation: false, tag: "" };
}

/**
 * Kiểm tra tin nhắn có giống bài quảng cáo tour du lịch / thanh lý vé máy bay / phòng khách sạn không.
 */
function isTourPost(text, cfg) {
  if (!text) return false;
  const norm = cleanSpaces(text).trim();
  const lower = norm.toLowerCase();

  if ((cfg.ignoreKeywords || []).some((kw) => lower.includes(kw.toLowerCase()))) {
    return false;
  }

  const dealInfo = detectFlightHotelDeal(norm);
  const hasPrice = /(?:#?\d{3,5}\s?k\b|\d{1,3}(?:[.,]\d{3}){2}|\d+(?:[.,]\d+)?\s?(?:tr|triệu|củ)|\d\d?xx\s*(?:k|\/))/i.test(
    lower
  );

  // Bài thanh lý vé máy bay / phòng khách sạn có thể viết ngắn gọn (>= 24 ký tự)
  if (dealInfo.isDeal && norm.length >= 24) {
    if (dealInfo.isLiquidation || hasPrice || norm.length >= 45) {
      return true;
    }
  }

  if (norm.length < 40) return false;

  const hits = (cfg.tourKeywords || []).filter((kw) =>
    lower.includes(kw.toLowerCase())
  );

  return hits.length >= 2 || (hits.length >= 1 && hasPrice);
}

/**
 * Trích xuất ngày khởi hành / ngày hết hạn (chọn ngày khởi hành xa nhất trong bài chùm tour).
 */
function extractExpiryDate(text, defaultExpireDays = 7, now = new Date()) {
  const norm = cleanSpaces(text);
  const sanitized = norm
    .replace(/\b24\/(?:7|24)\b/g, " ")
    .replace(/\b[34]\/[45]\s*(?:\*|★|sao)\b/gi, " ")
    // Không nhầm ký hiệu "1/", "2/", "3/" đầu dòng là ngày tháng
    .replace(/(?:^|\n)\s*\d{1,2}\/\s+/g, "\n");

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
      if (nowMonth >= 10 && month <= 6) {
        year = nowYear + 1;
      }
    }

    if (year < nowYear - 1 || year > nowYear + 2) continue;

    const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
    if (dt.getMonth() !== month - 1 || dt.getDate() !== day) continue;

    const diffDays = (dt.getTime() - now.getTime()) / (24 * 3600 * 1000);
    if (diffDays >= -60 && diffDays <= 370) {
      candidates.push(dt);
    }
  }

  // Hỗ trợ nhận diện "Tết Nguyên Đán / Tết Âm lịch / Mùng 1,2,3,4 Tết" khi bài không ghi ngày dương (Tết Âm 2027 ~ giữa tháng 2/2027)
  if (candidates.length === 0 && /tết nguyên đán|tết âm|mùng\s*[1-6]\s*tết/i.test(norm)) {
    const tetYear = nowMonth >= 6 ? nowYear + 1 : nowYear;
    return new Date(tetYear, 1, 15, 23, 59, 59, 999).toISOString();
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.getTime() - a.getTime());
    return candidates[0].toISOString();
  }

  const fallback = new Date(now.getTime() + defaultExpireDays * 24 * 60 * 60 * 1000);
  return fallback.toISOString();
}

/**
 * Trích xuất nhãn Ngày khởi hành ngắn gọn, rõ ràng để hiển thị ngay trên bìa thẻ tour.
 */
function extractDepartureDateLabel(text, now = new Date()) {
  const norm = cleanSpaces(text);
  const sanitized = norm
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b24\/(?:7|24)\b/g, " ")
    .replace(/\b[34]\/[45]\s*(?:\*|★|⭐|sao)\b/gi, " ")
    .replace(/(?:^|\n)\s*\d{1,2}\/\s+/g, "\n");

  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;

  // Kiểm tra trường hợp 1 khoảng ngày duy nhất (VD: "03/02 – 13/02/2027" hoặc "24/12 - 27/12")
  const allDatesRegex = /\b(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\b/g;
  const seen = new Map();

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
      if (nowMonth >= 10 && month <= 6) {
        year = nowYear + 1;
      }
    }

    if (year < nowYear - 1 || year > nowYear + 2) continue;

    const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
    if (dt.getMonth() !== month - 1 || dt.getDate() !== day) continue;

    const diffDays = (dt.getTime() - now.getTime()) / (24 * 3600 * 1000);
    if (diffDays >= -60 && diffDays <= 370) {
      const dd = String(day).padStart(2, "0");
      const mm = String(month).padStart(2, "0");
      const key = `${year}-${mm}-${dd}`;
      if (!seen.has(key)) {
        seen.set(key, {
          dt,
          diffDays,
          short: `${dd}/${mm}`,
          full: `${dd}/${mm}/${year}`,
          hasExplicitYear: Boolean(m[3]),
        });
      }
    }
  }

  const allDates = Array.from(seen.values()).sort((a, b) => a.dt.getTime() - b.dt.getTime());
  if (allDates.length > 0) {
    const upcoming = allDates.filter((d) => d.diffDays >= -1);
    const list = upcoming.length > 0 ? upcoming : allDates;

    if (list.length === 1) {
      return list[0].full;
    }
    if (list.length === 2) {
      // Kiểm tra xem có phải dạng khoảng ngày "dd/mm – dd/mm" không
      const rangeRe = new RegExp(
        `\\b0?${Number(list[0].short.slice(0, 2))}[\\/.\\-]0?${Number(list[0].short.slice(3, 5))}\\s*[–\\-]\\s*0?${Number(
          list[1].short.slice(0, 2)
        )}[\\/.\\-]0?${Number(list[1].short.slice(3, 5))}`,
        "i"
      );
      if (rangeRe.test(sanitized)) {
        return `${list[0].short} – ${list[1].full}`;
      }
      return `${list[0].short}, ${list[1].short}`;
    }
    if (list.length === 3) {
      return `${list[0].short}, ${list[1].short}, ${list[2].short}`;
    }
    return `${list[0].short}, ${list[1].short} (+${list.length - 2} ngày)`;
  }

  // Trường hợp ghi "Ngày 22, 27, 29" không kèm tháng
  const dayOnlyMatches = [];
  for (const m of sanitized.matchAll(/\bngày\s+(\d{1,2}(?:\s*,\s*\d{1,2})*)/gi)) {
    for (const part of m[1].split(",")) {
      const n = Number(part.trim());
      if (n >= 1 && n <= 31 && !dayOnlyMatches.includes(n)) {
        dayOnlyMatches.push(n);
      }
    }
  }
  if (dayOnlyMatches.length > 0) {
    dayOnlyMatches.sort((a, b) => a - b);
    const monthMatch = sanitized.match(/tháng\s*(\d{1,2})/i);
    if (monthMatch) {
      const mm = String(Number(monthMatch[1])).padStart(2, "0");
      return dayOnlyMatches
        .slice(0, 3)
        .map((d) => `${String(d).padStart(2, "0")}/${mm}`)
        .join(", ");
    }
    return `Ngày ${dayOnlyMatches.slice(0, 3).join(", ")}`;
  }

  // Trường hợp "hằng ngày" / "hàng ngày"
  if (/h[ằà]ng\s*ngày/i.test(norm)) {
    return "Hằng ngày";
  }

  // Trường hợp Mùng Tết
  const mungNums = [];
  for (const m of norm.matchAll(/(?:mùng|mồng)\s*(\d(?:\s*[,&\-]\s*\d)*)/gi)) {
    for (const part of m[1].split(/[,&\-]/)) {
      const n = part.trim();
      if (n && !mungNums.includes(n)) mungNums.push(n);
    }
  }
  if (mungNums.length > 0) {
    return `Mùng ${mungNums.slice(0, 3).join(", ")} Tết`;
  }

  if (/tết nguyên đán|tết âm/i.test(norm)) {
    return "Tết Nguyên Đán";
  }
  if (/tết dương/i.test(norm)) {
    return "Tết Dương Lịch";
  }

  const dealInfo = detectFlightHotelDeal(norm);
  if (dealInfo.dealType === "hotel" || dealInfo.dealType === "combo") {
    return "Nhận phòng linh hoạt";
  }

  return "Linh hoạt";
}

function parsePriceToVndNumber(formatted) {
  const m = String(formatted || "").match(/(\d{1,3}(?:\.\d{3}){2})/);
  if (m) return Number(m[1].replace(/\./g, ""));
  return Infinity;
}

function formatNormalizedPrice(raw) {
  const s = raw.replace(/^#+/, "").trim();
  const kBigMatch = s.match(/^(\d{1,3})[.,](\d{3})\s*k$/i);
  if (kBigMatch) {
    return `${Number(kBigMatch[1])}.${kBigMatch[2]}.000đ`;
  }
  const kMatch = s.match(/^(\d{4,5})\s*k$/i);
  if (kMatch) {
    const val = Number(kMatch[1]);
    return `${Math.floor(val / 1000)}.${String(val % 1000).padStart(3, "0")}.000đ`;
  }
  const kSmallMatch = s.match(/^(\d{3})\s*k$/i);
  if (kSmallMatch) {
    return `${kSmallMatch[1]}.000đ`;
  }
  const trMatch = s.match(/^(\d{1,3})[.,](\d{1,2})\s*(?:tr|triệu)$/i);
  if (trMatch) {
    const decimals = trMatch[2].padEnd(3, "0").slice(0, 3);
    return `${trMatch[1]}.${decimals}.000đ`;
  }
  const tr2Match = s.match(/^(\d{1,3})\s*(?:tr|triệu)\s*(\d{1,3})$/i);
  if (tr2Match) {
    const decimals = tr2Match[2].padEnd(3, "0").slice(0, 3);
    return `${tr2Match[1]}.${decimals}.000đ`;
  }
  if (/^\d{1,3}(?:[.,]\d{3}){2}(?:\s*(?:đ|vnđ|vnd))?$/i.test(s)) {
    const digits = s.replace(/[^\d.,]/g, "").replace(/,/g, ".");
    return `${digits}đ`;
  }
  return s;
}

function stripGiftPrices(text) {
  return cleanSpaces(text)
    .replace(
      /(?:quà tặng|tặng ngay|tặng kèm|trị giá|đặt cọc|cọc chỉ|phụ thu|trích đóng góp|đóng góp|chi phí dự kiến)[^.\n]{0,45}?#?\d[\d.,\s]*(?:đ|vnđ|vnd|tr|triệu|k)\b/gi,
      " "
    )
    .replace(/\b30\.000\s*đ\b/gi, " ");
}

/**
 * Lấy tất cả các mức giá hợp lệ trong một khối văn bản, trả về mức giá tốt nhất (thấp nhất >= 500.000đ).
 */
function extractAllPrices(text) {
  const norm = stripGiftPrices(text);
  const tokenRe =
    /(?:#+\d{1,3}[.,]?\d{3}\s*k\b|\b\d{1,3}(?:[.,]\d{3}){2}\s*(?:đ|vnđ|vnd)?\b|\b\d{1,3}[.,]\d{3}\s*k\b|\b\d{4,5}\s*k\b|\b\d{1,3}[.,]\d{1,2}\s*(?:tr|triệu)\b|\b\d{1,3}\s*(?:tr|triệu)\s*\d{1,3}\b)/gi;

  const found = [];
  for (const m of norm.matchAll(tokenRe)) {
    const formatted = formatNormalizedPrice(m[0]);
    const num = parsePriceToVndNumber(formatted);
    if (num >= 450000 && num <= 300000000) {
      found.push({ formatted, num });
    }
  }
  return found;
}

function extractPrice(text) {
  const all = extractAllPrices(text);
  if (all.length > 0) {
    all.sort((a, b) => a.num - b.num);
    return all[0].formatted;
  }
  const norm = stripGiftPrices(text);
  const xxx = norm.match(/#?\b(\d{1,2})[.,]?xxx\s*k\b/i);
  if (xxx) {
    return `Từ ${xxx[1]}.xxx.000đ`;
  }
  const room = norm.match(/#?(\d)(\d)xx\s*\/?\s*(?:phòng|khách|người|đêm)/i);
  if (room) {
    return `Từ ${room[1]}.${room[2]}xx.000đ`;
  }
  return "Liên hệ giá tốt";
}

function extractDuration(text) {
  const norm = cleanSpaces(text);
  const m = norm.match(
    /(?:^|\s|[(\[|–\-])(\d+\s?n\s?\d+\s?[đd]|\d+\s?ngày\s?\d+\s?đêm|\d+\s?ngày)(?=\s|$|[.,)\]|–\-])/i
  );
  if (!m) return "Lịch trình linh hoạt";
  return m[1]
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/(\d)\s*N\s*(\d)\s*[ĐD]/, "$1N$2Đ");
}

/**
 * Nhận diện phương tiện di chuyển chính xác cho từng lựa chọn tour (Máy bay / Hãng bay / Tàu cao tốc / Ô tô / Nghỉ dưỡng).
 */
function extractTransport(blockText, fallbackText = "") {
  const detectIn = (raw) => {
    const s = cleanSpaces(raw);
    const lower = s.toLowerCase();

    // Hãng hàng không cụ thể
    if (/vietnam\s*airlines/i.test(lower)) return "✈️ Vietnam Airlines";
    if (/vietjet/i.test(lower)) return "✈️ Vietjet Air";
    if (/china\s*airlines/i.test(lower)) return "✈️ China Airlines";
    if (/starlux/i.test(lower)) return "✈️ Starlux Airlines";
    if (/turkish\s*airlines/i.test(lower)) return "✈️ Turkish Airlines";
    if (/shandong\s*airlines/i.test(lower)) return "✈️ Shandong Airlines";
    if (/lucky\s*air/i.test(lower)) return "✈️ Lucky Airlines";
    if (/sun\s*ph[uú]\s*qu[oố]c\s*airways/i.test(lower)) return "✈️ Sun PhuQuoc Airways";
    if (/✈️\s*7c\b/i.test(s)) return "✈️ Hãng bay 7C";
    if (/✈️\s*we\b/i.test(s)) return "✈️ Hãng bay WE";

    const hasRail = /tàu cao tốc|tàu charter|cao tốc hai chiều|02 chặng tàu cao tốc/i.test(lower);
    const hasFlight =
      /đường bay|vé khứ hồi|hãng bay|bay thẳng|hàng không|airlines|airways|\([a-z]{3}\/\/[a-z]{3}\)|✈️\s*(?:tour|bay|khởi hành|vé|\d)/i.test(
        s
      );
    const hasSleeperBus = /bus giường nằm|xe giường nằm|cabin/i.test(lower);
    const hasRoad =
      hasSleeperBus ||
      /di chuyển bằng ô tô|phương tiện:\s*ô tô|tour đường bộ|khởi hành đường bộ|khởi hành từ cửa khẩu|xe đưa đón 2 chiều/i.test(
        lower
      );
    const hasCruise = /du thuyền/i.test(lower);

    if (hasFlight && hasRail) return "✈️ Máy bay + 🚄 Tàu cao tốc";
    if (hasRoad && hasRail) return "🚌 Ô tô + 🚄 Tàu cao tốc";
    if (hasFlight) return "✈️ Máy bay";
    if (hasRail) return "🚄 Tàu cao tốc";
    if (hasCruise) return "🚢 Du thuyền";
    if (hasSleeperBus) return "🚌 Xe giường nằm";
    if (hasRoad) return "🚌 Ô tô đường bộ";
    if (/khách sạn\s*\d|resort|hạng phòng|phòng\/đêm|buffet sáng/i.test(lower) && !/tour/i.test(lower)) {
      return "🏨 Combo Nghỉ dưỡng";
    }
    return "";
  };

  return detectIn(blockText) || detectIn(fallbackText) || "🚌 Xe du lịch trọn gói";
}

function detectCategoryAndLocation(
  text,
  groupName = "",
  fallbackLocation = "Hạ Long",
  fallbackCategory = ["domestic"]
) {
  const textLower = cleanSpaces(text).toLowerCase();
  const groupLower = cleanSpaces(groupName).toLowerCase();

  const locMap = [
    // === Tour Trung Quốc ===
    ["lệ giang", "Lệ Giang", "china"],
    ["ngọc long", "Lệ Giang", "china"],
    ["shangrila", "Lệ Giang", "china"],
    ["kiệu tử", "Kiệu Tử Sơn", "china"],
    ["đại hải thảo sơn", "Kiệu Tử Sơn", "china"],
    ["đại lý", "Đại Lý", "china"],
    ["nhĩ hải", "Đại Lý", "china"],
    ["côn minh", "Côn Minh", "china"],
    ["điền trì", "Côn Minh", "china"],
    ["hà khẩu", "Vân Nam", "china"],
    ["bình biên", "Vân Nam", "china"],
    ["kiến thủy", "Vân Nam", "china"],
    ["mông tự", "Vân Nam", "china"],
    ["di lặc", "Vân Nam", "china"],
    ["vân nam", "Vân Nam", "china"],
    ["cáp nhĩ tân", "Cáp Nhĩ Tân", "china"],
    ["tuyết hương", "Cáp Nhĩ Tân", "china"],
    ["cửu trại câu", "Cửu Trại Câu", "china"],
    ["thành đô", "Cửu Trại Câu", "china"],
    ["trùng khánh", "Cửu Trại Câu", "china"],
    ["phượng hoàng cổ trấn", "Phượng Hoàng Cổ Trấn", "china"],
    ["trương gia giới", "Trương Gia Giới", "china"],
    ["thiên môn sơn", "Trương Gia Giới", "china"],
    ["nghi xương", "Trương Gia Giới", "china"],
    ["phượng hoàng", "Phượng Hoàng Cổ Trấn", "china"],
    ["thượng hải", "Thượng Hải", "china"],
    ["giang nam", "Thượng Hải", "china"],
    ["ô trấn", "Thượng Hải", "china"],
    ["hàng châu", "Thượng Hải", "china"],
    ["tô châu", "Thượng Hải", "china"],
    ["bắc kinh", "Bắc Kinh", "china"],
    ["vạn lý trường thành", "Bắc Kinh", "china"],
    ["cố cung", "Bắc Kinh", "china"],
    ["nam ninh", "Nam Ninh", "china"],
    ["thái bình cổ trấn", "Nam Ninh", "china"],
    ["thanh tú sơn", "Nam Ninh", "china"],
    ["quế lâm", "Nam Ninh", "china"],
    ["bằng tường", "Bằng Tường", "china"],
    ["quảng châu", "Trung Quốc", "china"],
    ["thâm quyến", "Trung Quốc", "china"],
    ["hải nam", "Trung Quốc", "china"],
    ["tam á", "Trung Quốc", "china"],
    ["tân cương", "Trung Quốc", "china"],
    ["nội mông", "Trung Quốc", "china"],
    ["trung quốc", "Trung Quốc", "china"],

    // === Tour Châu Âu ===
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
    ["nước nga", "Châu Âu", "europe"],
    ["moscow", "Châu Âu", "europe"],

    // === Tour Trong Nước ===
    ["phú quốc", "Phú Quốc", "domestic"],
    ["tam đảo", "Tam Đảo", "domestic"],
    ["vĩnh phúc", "Tam Đảo", "domestic"],
    ["yên tử", "Yên Tử", "domestic"],
    ["vân đồn", "Vân Đồn", "domestic"],
    ["bái tử long", "Vân Đồn", "domestic"],
    ["hạ long", "Hạ Long", "domestic"],
    ["cát bà", "Hạ Long", "domestic"],
    ["ninh bình", "Ninh Bình", "domestic"],
    ["tràng an", "Ninh Bình", "domestic"],
    ["tam cốc", "Ninh Bình", "domestic"],
    ["hoa lư", "Ninh Bình", "domestic"],
    ["hang múa", "Ninh Bình", "domestic"],
    ["bái đính", "Ninh Bình", "domestic"],
    ["bái đình", "Ninh Bình", "domestic"],
    ["tam chúc", "Ninh Bình", "domestic"],
    ["đà nẵng", "Đà Nẵng", "domestic"],
    ["hội an", "Đà Nẵng", "domestic"],
    ["bà nà", "Đà Nẵng", "domestic"],
    ["nha trang", "Nha Trang", "domestic"],
    ["cam ranh", "Nha Trang", "domestic"],
    ["đà lạt", "Đà Lạt", "domestic"],
    ["quy nhơn", "Quy Nhơn", "domestic"],
    ["kỳ co", "Quy Nhơn", "domestic"],
    ["eo gió", "Quy Nhơn", "domestic"],
    ["phú yên", "Quy Nhơn", "domestic"],
    ["côn đảo", "Côn Đảo", "domestic"],
    ["hà giang", "Hà Giang", "domestic"],
    ["đồng văn", "Hà Giang", "domestic"],
    ["mã pí lèng", "Hà Giang", "domestic"],
    ["cao bằng", "Hà Giang", "domestic"],
    ["bắc kạn", "Hà Giang", "domestic"],
    ["bắc kan", "Hà Giang", "domestic"],
    ["bản giốc", "Hà Giang", "domestic"],
    ["ba bể", "Hà Giang", "domestic"],
    ["mù cang chải", "Sapa", "domestic"],
    ["tà xùa", "Tà Xùa", "domestic"],
    ["mộc châu", "Mộc Châu", "domestic"],
    ["moc chau", "Mộc Châu", "domestic"],
    ["sapa", "Sapa", "domestic"],
    ["sa pa", "Sapa", "domestic"],
    ["fansipan", "Sapa", "domestic"],
    ["điện biên", "Sapa", "domestic"],
    ["mai châu", "Mộc Châu", "domestic"],
    ["huế", "Đà Nẵng", "domestic"],
    ["quảng bình", "Đà Nẵng", "domestic"],
    ["phong nha", "Đà Nẵng", "domestic"],
    ["mũi né", "Nha Trang", "domestic"],
    ["phan thiết", "Nha Trang", "domestic"],
    ["tây nguyên", "Đà Lạt", "domestic"],
    ["măng đen", "Đà Lạt", "domestic"],
    ["buôn ma thuột", "Đà Lạt", "domestic"],
    ["miền tây", "Miền Tây", "domestic"],
    ["cần thơ", "Miền Tây", "domestic"],
    ["cà mau", "Miền Tây", "domestic"],
    ["mỹ tho", "Miền Tây", "domestic"],
    ["bến tre", "Miền Tây", "domestic"],
    ["củ chi", "Miền Tây", "domestic"],
    ["vũng tàu", "Vũng Tàu", "domestic"],
    ["hồ tràm", "Vũng Tàu", "domestic"],
    ["đại lải", "Đại Lải", "domestic"],
    ["ba vì", "Ba Vì", "domestic"],
    ["cô tô", "Hạ Long", "domestic"],
    ["lý sơn", "Đà Nẵng", "domestic"],
    ["sầm sơn", "Thanh Hóa", "domestic"],
    ["cửa lò", "Nghệ An", "domestic"],
    ["tp.hcm", "TP.HCM", "domestic"],
    ["tphcm", "TP.HCM", "domestic"],
    ["sài gòn", "TP.HCM", "domestic"],
    ["hồ chí minh", "TP.HCM", "domestic"],

    // === Quốc tế khác ===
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
    ["nagoya", "Nhật Bản", "international"],
    ["shirakawago", "Nhật Bản", "international"],
    ["phú sĩ", "Nhật Bản", "international"],
    ["phú sỹ", "Nhật Bản", "international"],
    ["kyoto", "Nhật Bản", "international"],
    ["đài loan", "Đài Loan", "international"],
    ["đài bắc", "Đài Loan", "international"],
    ["đài trung", "Đài Loan", "international"],
    ["cao hùng", "Đài Loan", "international"],
    ["singapore", "Singapore", "international"],
    ["malaysia", "Singapore", "international"],
    ["bali", "Bali", "international"],
    ["dubai", "Thổ Nhĩ Kỳ", "international"],
    ["thổ nhĩ kỳ", "Thổ Nhĩ Kỳ", "international"],
    ["thảm bay", "Thổ Nhĩ Kỳ", "international"],
    ["istanbul", "Thổ Nhĩ Kỳ", "international"],
    ["cappadocia", "Thổ Nhĩ Kỳ", "international"],
    ["maroc", "Thổ Nhĩ Kỳ", "international"],
    ["châu úc", "Singapore", "international"],
    ["nước úc", "Singapore", "international"],
    ["sydney", "Singapore", "international"],
    ["melbourne", "Singapore", "international"],
    ["ai cập", "Thổ Nhĩ Kỳ", "international"],
    ["ấn độ", "Thái Lan", "international"],
    ["viêng chăn", "Thái Lan", "international"],
    ["luang prabang", "Thái Lan", "international"],
    ["campuchia", "Thái Lan", "international"],
  ];

  let bestHit = null;
  for (const entry of locMap) {
    const [kw, label, cat] = entry;
    if (kw === "trung quốc") continue;
    const pos = textLower.indexOf(kw);
    if (pos !== -1) {
      if (!bestHit || pos < bestHit.pos || (pos === bestHit.pos && kw.length > bestHit.kw.length)) {
        bestHit = { pos, kw, label, cat };
      }
    }
  }

  if (bestHit) {
    return { location: bestHit.label, category: [bestHit.cat] };
  }

  // Dự phòng khớp không dấu (VD: "WYNDHAM VEDANA NINH BINH" viết hoa không dấu -> vẫn nhận đúng "Ninh Bình")
  const stripAccents = (s) =>
    String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  const textAscii = stripAccents(textLower);
  let bestAsciiHit = null;
  for (const entry of locMap) {
    const [kw, label, cat] = entry;
    if (kw === "trung quốc" || kw.length < 5) continue;
    const kwAscii = stripAccents(kw);
    if (kwAscii.length < 5) continue;
    const pos = textAscii.indexOf(kwAscii);
    if (pos !== -1) {
      if (!bestAsciiHit || pos < bestAsciiHit.pos || (pos === bestAsciiHit.pos && kwAscii.length > bestAsciiHit.kw.length)) {
        bestAsciiHit = { pos, kw: kwAscii, label, cat };
      }
    }
  }
  if (bestAsciiHit) {
    return { location: bestAsciiHit.label, category: [bestAsciiHit.cat] };
  }

  if (textLower.includes("trung quốc") || textAscii.includes("trung quoc")) {
    return { location: "Trung Quốc", category: ["china"] };
  }

  for (const [kw, label, cat] of locMap) {
    if (groupLower.includes(kw)) {
      return { location: label, category: [cat] };
    }
  }

  return { location: fallbackLocation, category: fallbackCategory };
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

function cleanOptionTitle(rawLine) {
  let s = cleanSpaces(rawLine)
    .replace(/^(?:[-•*+✓✔▶]|👉|🔥|✈️|📍|🎯|💎|🌟|✨|🌸|🏮|🌼|🏖️|🏔️|❄️|🌊|🎿|🎉|⛅|🌺|🧧|🛑|🍂|🇲🇦|\s)+/u, "")
    .replace(/^0?[1-9]\s*[.)/]\s*/, "")
    .replace(/#(\d)/g, "$1")
    .trim();

  // Nếu dòng dạng "Kiệu Tử Sơn – Côn Minh 4N4Đ: 6290K" thì bỏ phần ": 6290K" ở đuôi để tên gọn đẹp
  s = s.replace(/\s*[:=]+>\s*.*$/, "").replace(/\s*:\s*#?\d[\d.,]*\s*(?:k|đ|vnđ|tr|triệu)\b.*$/i, "").trim();
  return s.slice(0, 90);
}

/**
 * Nhận diện xem một dòng có phải tiêu đề mở đầu của một Lựa chọn Tour / Lộ trình con không.
 */
function isOptionHeaderLine(line) {
  const s = cleanSpaces(line).trim();
  if (s.length < 6 || s.length > 130) return false;

  // Dạng dòng lịch khởi hành kèm thời lượng khác nhau (VD: "26/12 (5 ngày 4 đêm) - 6.990k/ người")
  if (
    /^\d{1,2}[\/.-]\d{1,2}\s*\(\d+\s*ngày\s*\d+\s*đêm\)\s*[-–:]\s*#?\d/i.test(s)
  ) {
    return true;
  }

  // Loại ngay các dòng mở đầu bằng ngày tháng đơn thuần (VD: "🧧6/2 (M1 Tết) - 21.900k", "01/01/2027")
  if (/^(?:[^\w\d\n]{0,4}\s*)?\d{1,2}[\/.-]\d{1,2}\b/u.test(s)) {
    return false;
  }

  // Bỏ qua các dòng tiêu đề mục chung không phải tên 1 lộ trình riêng
  if (
    /^(?:📅|🗓|💰|✨|🎁|🌸|🌟|📌|🌍|❤️|💙|📩|⚠️|🚫)?\s*(?:lịch khởi hành|tổng hợp lịch|điểm nhấn|điểm đến hấp dẫn|những điểm|dịch vụ bao gồm|giá tour|ưu đãi bao gồm|thông tin liên hệ|nhận đặt dịch vụ|chọn ngay hành trình|thêm một chuyến đi|rinh trọn combo|tặng combo|cùng loạt đặc quyền|ăn uống)/iu.test(
      s
    )
  ) {
    return false;
  }

  // 1. Dạng đánh số rõ ràng: "1. HÀ NỘI – ...", "01. KIỆU TỬ...", "1/ Bình Biên...", "🏖️ 1. HÀ NỘI..."
  if (/^(?:[^\w\d\n]{0,4}\s*)?0?[1-9]\s*[.)/]\s*[^\d\s].{6,}/u.test(s)) {
    // Không nhầm với dòng ngày tháng như "🧧6/2 (M1 Tết)" hoặc "01/01/2027"
    if (/^(?:[^\w\d\n]{0,4}\s*)?\d{1,2}\/\d{1,2}/u.test(s)) return false;
    return true;
  }

  // 2. Dạng Hãng hàng không riêng biệt (như bài Đài Loan / Hàn Quốc có nhiều hãng bay):
  if (
    /^(?:[^\w\n]{0,4}\s*)?(?:CHINA\s+AIRLINES|VIETJET(?:\s+AIR)?|VIETNAM\s+AIRLINES|STARLUX(?:\s+AIRLINES)?|✈️\s*7C\b|✈️\s*WE\b)/iu.test(
      s
    )
  ) {
    return true;
  }

  // 3. Dạng tiêu đề tuyến có dấu nối "–" hoặc "-" kèm thời lượng (3N2Đ, 4N4Đ, 5 ngày 5 đêm, 1 ngày)
  const hasRouteDash = /(?:\s[–\-]\s|[A-ZÀ-Ỹ]\s*-\s*[A-ZÀ-Ỹ])/u.test(s);
  const hasDur = /\b(?:\d+\s?n\s?\d+\s?[đd]|\d+\s?ngày(?:\s?\d+\s?đêm)?)\b/i.test(s);
  if (hasRouteDash && hasDur && !/^(?:▪️|•|-|\+)\s*\d{1,2}[\/.-]\d{1,2}/u.test(s)) {
    return true;
  }

  // 4. Dạng mở đầu bằng icon định tuyến đặc trưng trong bài chùm tour: "📍 HÀ KHẨU – ...", "🎉 Côn Minh - ...", "🌸 Hà Giang miền đá nở hoa 3n2d", "🇲🇦 MAROC – ..."
  if (
    /^(?:📍|🎉|⛅|🌺|🧧|🛑|🇲🇦|🌸\s*🌸)\s*.{8,}/u.test(s) &&
    (hasRouteDash || hasDur || /maroc|hà giang|tà xùa|mù cang chải|cao bằng|sapa|ninh bình/i.test(s)) &&
    !/^(?:📍\s*)?(?:vp\s|trụ sở|văn phòng|dốc thẩm mã|dinh thự|phố cổ đồng văn|đèo mã pí lèng|sông nho quế|dịch vụ)/iu.test(
      s
    )
  ) {
    return true;
  }

  // 5. Dạng dòng lịch khởi hành kèm thời lượng khác nhau (VD: "26/12 (5 ngày 4 đêm) - 6.990k/ người")
  if (
    /^\d{1,2}[\/.-]\d{1,2}\s*\(\d+\s*ngày\s*\d+\s*đêm\)\s*[-–:]\s*#?\d/i.test(s)
  ) {
    return true;
  }

  // Các dòng mở đầu bằng ngày tháng đơn thuần (VD: "🧧6/2 (M1 Tết) - 21.900k") là dòng lịch/giá con, không phải tiêu đề lộ trình
  if (/^(?:[^\w\d\n]{0,4}\s*)?\d{1,2}[\/.-]\d{1,2}\b/u.test(s)) {
    return false;
  }

  return false;
}

/**
 * Tự động bóc tách danh sách các Lựa chọn Tour (lộ trình khác nhau / phương tiện khác nhau / hãng bay khác nhau)
 * bên trong cùng 1 bài đăng Zalo.
 */
function extractTourOptions(
  cleanedBody,
  groupName = "",
  parentLocation = "Hạ Long",
  parentCategory = ["domestic"],
  parentDuration = "Lịch trình linh hoạt"
) {
  const lines = cleanSpaces(cleanedBody)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 3) return [];

  // Tìm tất cả vị trí dòng header của từng lựa chọn con (bỏ qua dòng 0 là tiêu đề chung của cả bài)
  const headerIndices = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[-=_*~]{4,}$/.test(line)) continue;
    if (isOptionHeaderLine(line)) {
      headerIndices.push(i);
    }
  }

  // Chỉ lấy phần mở bài (trước lựa chọn 1) làm ngữ cảnh phương tiện mặc định để không bị lây phương tiện giữa các lựa chọn con
  const preambleText =
    headerIndices.length > 0 ? lines.slice(0, headerIndices[0]).join("\n") : lines[0] || "";

  let rawBlocks = [];

  if (headerIndices.length >= 2) {
    for (let h = 0; h < headerIndices.length; h++) {
      const start = headerIndices[h];
      const end = h + 1 < headerIndices.length ? headerIndices[h + 1] : lines.length;
      const chunkLines = [];
      for (let k = start; k < end; k++) {
        if (/^[-=_*~]{4,}$/.test(lines[k])) break;
        // Dừng nếu gặp phần mô tả chung cuối bài (VD: "✨ ĐI BẮC KINH – NHẤT ĐỊNH...", "🌸 ĐIỂM HẤP DẪN CỦA HÀNH TRÌNH")
        if (
          k > start &&
          /^(?:✨|🌸|🌟|❤️|💙|🎊|💥)\s*(?:điểm hấp dẫn|điểm nhấn|những điểm nhấn|đi .+ nhất định|thêm một chuyến đi|tết xuất ngoại|giá kích cầu)/iu.test(
            lines[k]
          )
        ) {
          break;
        }
        chunkLines.push(lines[k]);
      }
      rawBlocks.push(chunkLines);
    }
  } else {
    // Dự phòng: bài chia thành 2+ khối bằng dấu "=====" hoặc "-----" (như bài Thổ Nhĩ Kỳ ===== Maroc)
    const sections = cleanSpaces(cleanedBody)
      .split(/\n\s*[-=]{5,}\s*\n/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 35);

    if (sections.length >= 2) {
      const validSections = sections.filter(
        (sec) => extractAllPrices(sec).length > 0 && extractDuration(sec) !== "Lịch trình linh hoạt"
      );
      if (validSections.length >= 2) {
        rawBlocks = validSections.map((sec) =>
          sec
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
        );
      }
    }
  }

  if (rawBlocks.length < 2) return [];

  // Chuyển từng khối thành Option hợp lệ (phải có ít nhất giá hoặc thời lượng hoặc lịch khởi hành để không nhầm với list điểm tham quan)
  const options = [];
  for (const bLines of rawBlocks) {
    if (bLines.length === 0) continue;
    const blockText = bLines.join("\n");
    const prices = extractAllPrices(blockText);
    const dur = extractDuration(blockText);
    const hasSchedule = /\b(?:kh|khởi hành|mùng\s*\d|\d{1,2}[\/.-]\d{1,2}|hằng ngày|hàng ngày)\b/i.test(
      blockText
    );

    if (prices.length === 0 && dur === "Lịch trình linh hoạt" && !hasSchedule) {
      continue;
    }

    const price = extractPrice(blockText);
    const transport = extractTransport(blockText, preambleText);
    const { location, category } = detectCategoryAndLocation(
      blockText,
      "",
      parentLocation,
      parentCategory
    );
    let name = cleanOptionTitle(bLines[0]);
    if (/^✈️?\s*7c$/i.test(name)) name = "Bay Hãng 7C (Jeju Air)";
    if (/^✈️?\s*we$/i.test(name)) name = "Bay Hãng WE";

    // Trích xuất lộ trình tham quan (dòng có dấu nối các điểm)
    const routeLine =
      bLines.find((l) => /(?:\s[–\-]\s|[A-ZÀ-Ỹ]\s*-\s*[A-ZÀ-Ỹ])/u.test(l) && l.length >= 12) || name;
    const route = cleanOptionTitle(routeLine)
      .replace(/\|\s*\d+\s*N\s*\d+\s*[ĐD].*$/i, "")
      .trim();

    // Lịch khởi hành tóm tắt
    const schedLines = bLines
      .slice(1)
      .filter((l) =>
        /(?:kh|khởi hành|ngày|mùng|tháng|\d{1,2}[\/.-]\d{1,2}|slot|hằng ngày|hàng ngày)/i.test(l)
      )
      .map((l) => l.replace(/^(?:[-•*+✓✔▶▪️]|📅|🗓️|🗓|🧧|❄️|💥)+\s*/u, "").trim())
      .slice(0, 4);

    const details = bLines
      .slice(1)
      .map((l) => l.replace(/^(?:[-•*+✓✔▶▪️🔹]|👉|🔥|📍|✨)+\s*/u, "").replace(/#(\d)/g, "$1").trim())
      .filter((l) => l.length >= 4);

    if (details.length === 0) {
      details.push(`Lộ trình: ${name}`);
    }

    options.push({
      id: `opt-${options.length + 1}`,
      name,
      route,
      location,
      category,
      duration: dur !== "Lịch trình linh hoạt" ? dur : parentDuration,
      transport,
      price,
      schedule: schedLines.join(" • ") || "Liên hệ lịch gần nhất",
      details: details.slice(0, 6),
    });
  }

  if (options.length < 2) return [];

  // Nếu có 2 lựa chọn trùng tên nhau (VD: cùng tuyến Kiệu Tử Sơn 4N4Đ nhưng 1 gói đi Ô tô #6990K, 1 gói đi Tàu cao tốc #7690K)
  // thì gắn thêm tên phương tiện / thời lượng vào sau tên lựa chọn để khách dễ phân biệt ngay trên nút bấm!
  const nameCounts = {};
  for (const opt of options) {
    nameCounts[opt.name] = (nameCounts[opt.name] || 0) + 1;
  }
  for (const opt of options) {
    if (nameCounts[opt.name] > 1) {
      const shortTrans = opt.transport.replace(/^[^\wÀ-ỹ]+/u, "").trim();
      opt.name = `${opt.name} (${shortTrans})`;
    }
  }

  return options;
}

/**
 * Chuyển đổi tin nhắn Zalo thành object Tour chuẩn cho Web Bio (hỗ trợ đa lựa chọn lộ trình & phương tiện).
 */
function parseTourMessage(
  { text, imageUrl, groupName = "", senderName = "", postedTime = "", messageId = "" },
  cfg,
  now = new Date()
) {
  const contactsReplaced = replaceContacts(text, cfg).trim();
  const cleanedText = stripAgencyFooter(contactsReplaced);
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const title = pickCleanTitle(lines);
  const baseDuration = extractDuration(cleanedText);
  const dealInfo = detectFlightHotelDeal(cleanedText);
  let transport = extractTransport(cleanedText);
  if (dealInfo.dealType === "flight" && !transport.includes("✈️")) {
    transport = "✈️ Vé máy bay";
  } else if (dealInfo.dealType === "hotel" && !transport.includes("🏨")) {
    transport = "🏨 Khách sạn / Resort";
  } else if (dealInfo.dealType === "combo" && !transport.includes("✈️") && !transport.includes("🏨")) {
    transport = "✈️ Combo Vé + Resort";
  }
  const { location, category } = detectCategoryAndLocation(cleanedText, groupName);
  const options = extractTourOptions(cleanedText, groupName, location, category, baseDuration);

  const highlights = lines
    .slice(1)
    .map((l) => l.replace(/^(?:[-•*+✓✔]|👉|🔥|✈️|📍|🎯|💎|🌟|✨)+\s*/u, "").replace(/#(\d)/g, "$1").trim())
    .filter((l) => l.length >= 10 && l !== title)
    .slice(0, 5);

  if (highlights.length === 0) {
    highlights.push(`Liên hệ Zalo/Hotline giữ chỗ: ${cfg.contactPhoneDisplay}`);
  }

  // Nếu bài có nhiều lộ trình thuộc nhiều nhóm danh mục, gộp đủ category để lọc tab nào cũng thấy!
  const mergedCategories = [...category];
  if (dealInfo.isDeal && !mergedCategories.includes("combo")) {
    mergedCategories.unshift("combo");
  }
  for (const opt of options) {
    for (const c of opt.category || []) {
      if (!mergedCategories.includes(c)) mergedCategories.push(c);
    }
  }

  // Giá hiển thị ngoài thẻ: lấy giá tốt nhất (thấp nhất) trong bài hoặc trong các lựa chọn
  let bestPrice = extractPrice(cleanedText);
  if (options.length >= 2) {
    const optPrices = options
      .map((o) => ({ formatted: o.price, num: parsePriceToVndNumber(o.price) }))
      .filter((p) => p.num < Infinity)
      .sort((a, b) => a.num - b.num);
    if (optPrices.length > 0) {
      bestPrice = optPrices[0].formatted;
    }
  }

  // Tổng hợp các loại phương tiện có trong bài
  const uniqueTransports = [];
  for (const opt of options) {
    if (opt.transport && !uniqueTransports.includes(opt.transport)) {
      uniqueTransports.push(opt.transport);
    }
  }
  const summaryTransport =
    uniqueTransports.length > 1
      ? `${uniqueTransports[0]} (+${uniqueTransports.length - 1})`
      : uniqueTransports[0] || transport;

  const expiresAt = extractExpiryDate(cleanedText, cfg.defaultExpireDays, now);
  const departureDate = extractDepartureDateLabel(cleanedText, now);
  const hash = crypto
    .createHash("md5")
    .update(messageId || `${normalizeForDedup(location)}:${normalizeForDedup(title)}`)
    .digest("hex")
    .slice(0, 10);

  const tag = dealInfo.isDeal
    ? dealInfo.tag
    : options.length >= 2
    ? `${options.length} LỘ TRÌNH`
    : /giờ chót|xả|sale|giảm/i.test(cleanedText)
    ? "GIỜ CHÓT"
    : "MỚI CẬP NHẬT";

  return rewriteTourPresentation({
    id: `zalo-${hash}`,
    rawTitle: title,
    title,
    location,
    duration: baseDuration,
    departureDate,
    dealType: dealInfo.dealType || "",
    transport: summaryTransport,
    category: mergedCategories,
    tag,
    rating: "4.9",
    oldPrice: "",
    price: bestPrice,
    hasMultipleOptions: options.length >= 2,
    optionCount: options.length,
    options,
    image: imageUrl || "",
    highlights,
    description: `${cleanedText.slice(0, 260)}${cleanedText.length > 260 ? "..." : ""}`,
    fullText: cleanedText,
    sourceGroup: cleanSpaces(groupName) || "Nhóm Du lịch",
    senderName: cleanSpaces(senderName).split(/\r?\n/).pop().trim() || "Đối tác Du lịch",
    postedDate: formatDateVN(now),
    postedTime: postedTime || formatTimeVN(now),
    contactPhone: cfg.contactPhoneDisplay,
    zaloUrl: cfg.zaloUrl,
    status: "active",
    createdAt: now.toISOString(),
    expiresAt,
  });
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
 * Rút gọn bản ghi tour cho phía trình duyệt (bỏ các trường nội bộ chỉ dùng cho bot & báo cáo Excel/Word)
 * để file tours-data.js nhẹ nhất có thể khi tải trên di động.
 */
function toWebTourPayload(t) {
  const out = {
    id: t.id,
    tourCode: t.tourCode || "",
    title: t.title,
    location: t.location,
    duration: t.duration,
    departureDate: t.departureDate || "",
    transport: t.transport || "",
    category: t.category || ["domestic"],
    tag: t.tag || "",
    rating: t.rating || "4.9",
    price: t.price || "",
    image: t.image || "",
    highlights: t.highlights || [],
    description: t.description || "",
    expiresAt: t.expiresAt || "",
  };
  if (t.oldPrice) out.oldPrice = t.oldPrice;
  if (t.fullText) out.fullText = t.fullText;
  if (Array.isArray(t.gallery) && t.gallery.length > 1) out.gallery = t.gallery;
  if (t.videoUrl) out.videoUrl = t.videoUrl;
  if (Array.isArray(t.options) && t.options.length >= 2) {
    out.options = t.options.map((o) => ({
      name: o.name,
      route: o.route,
      location: o.location,
      duration: o.duration,
      transport: o.transport,
      price: o.price,
      schedule: o.schedule,
      details: o.details,
      image: o.image,
    }));
  }
  return out;
}

/**
 * Ghi danh sách tour ra tours-data.json (đầy đủ cho bot/báo cáo) và tours-data.js (rút gọn & nén cho Web Bio).
 * Chỉ ghi lại file khi nội dung thực sự thay đổi để tránh đẩy commit thừa làm gián đoạn cache GitHub Pages.
 */
function syncToursToWeb(tours, outputDir) {
  const jsonPath = path.join(outputDir, "tours-data.json");
  const jsPath = path.join(outputDir, "tours-data.js");

  const nextJson = JSON.stringify(tours, null, 2);
  const webTours = (tours || []).map(toWebTourPayload);
  const nextJs = `window.AUTO_TOURS=${JSON.stringify(webTours)};\n`;

  const prevJson = fs.existsSync(jsonPath) ? fs.readFileSync(jsonPath, "utf8") : "";
  const prevJs = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "";

  if (prevJson !== nextJson) {
    fs.writeFileSync(jsonPath, nextJson, "utf8");
  }
  if (prevJs !== nextJs) {
    fs.writeFileSync(jsPath, nextJs, "utf8");
  }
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
  stripAgencyFooter,
  isClosedMessage,
  detectFlightHotelDeal,
  isTourPost,
  extractExpiryDate,
  extractDepartureDateLabel,
  extractTransport,
  extractTourOptions,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  findDuplicateTourIndex,
  syncToursToWeb,
  loadExistingTours,
};
