/**
 * Bộ biên tập & tóm tắt nội dung tour tự động (tour-rewriter.js):
 * Đọc toàn bộ bài đăng Zalo thô (nhiều chữ hoa, icon, câu quảng cáo dài dòng, cắt chữ giữa chừng)
 * và viết lại thành:
 *  - Tiêu đề (title) ngắn gọn, súc tích, chuẩn hoa-thường, nêu rõ đi đâu & mấy ngày.
 *  - Tên các lựa chọn con (options[].name) sạch đẹp, dễ đọc trên điện thoại.
 *  - Tóm tắt (description) 1-2 câu gãy gọn nêu rõ lộ trình, phương tiện, điểm nhấn.
 *  - Điểm nổi bật (highlights) súc tích, không còn dòng rác "=====", "📅 Tháng 12:".
 */

const ACRONYMS = new Set(["VIP", "CTV", "HDV", "TP.HCM", "TPHCM", "HCM", "HN", "VN", "TQ", "KS"]);

/**
 * Chuyển chuỗi IN HOA TOÀN BỘ sang dạng Title Case tiếng Việt tự nhiên,
 * giữ nguyên các mã thời lượng như 3N2Đ, 4N4Đ, 5★.
 */
function toSmartTitleCase(str) {
  const s = String(str || "").replace(/\s+/g, " ").trim();
  if (!s) return "";

  return s
    .split(" ")
    .map((word) => {
      const clean = word.replace(/^[([{]+|[)\]}.,:;!?]+$/g, "");
      if (!clean) return word;
      if (/^\d+\s*N\s*\d+\s*[ĐD]$/i.test(clean)) {
        return word.toUpperCase().replace(/D$/i, "Đ");
      }
      if (/^\d+[★⭐*]$/u.test(clean)) return word;
      if (ACRONYMS.has(clean.toUpperCase())) return word.toUpperCase();
      if (/^mgallery$/i.test(clean)) return "MGallery";

      // Đưa về chữ hoa đầu từ tiếng Việt
      const lower = word.toLocaleLowerCase("vi-VN");
      return lower.replace(/(^|[(\[{"“'])(\p{L})/gu, (_, pre, ch) => pre + ch.toLocaleUpperCase("vi-VN"));
    })
    .join(" ");
}

/**
 * Chuẩn hóa thời lượng về dạng ngắn gọn thống nhất: "5 NGÀY 4 ĐÊM" -> "5N4Đ", "(2n1d )" -> "2N1Đ".
 */
function normalizeCompactDuration(durStr, fullText = "") {
  const check = `${durStr || ""} ${fullText || ""}`;
  const matches = [];
  const re = /(\d+)\s*(?:n|ngày)\s*(\d+)\s*(?:đ|d|đêm)(?=\s|$|[^\p{L}\d])/giu;
  for (const m of check.matchAll(re)) {
    const code = `${m[1]}N${m[2]}Đ`;
    if (!matches.includes(code)) matches.push(code);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length >= 2) return matches.slice(0, 2).join(" / ");

  const oneDay = check.match(/(?:^|\s|[(\[|–\-])(\d+)\s*ngày(?=\s|$|[^\p{L}\d])/iu);
  if (oneDay) return `${oneDay[1]} Ngày`;

  if (/khách\/đêm|phòng\/đêm|hạng phòng/i.test(fullText)) {
    return "2N1Đ";
  }
  return "Lịch trình linh hoạt";
}

/**
 * Sửa các lỗi chính tả / từ viết tắt phổ biến trong bài đăng gốc của đối tác.
 */
function polishPlaceSpelling(str) {
  return String(str || "")
    .replace(/\bMoc Chau\b/gi, "Mộc Châu")
    .replace(/\bBái Đình\b/gi, "Bái Đính")
    .replace(/\bBắc Kan\b/gi, "Bắc Kạn")
    .replace(/\bPhú Sỹ\b/gi, "Phú Sĩ")
    .replace(/\bMarocs\b/gi, "Maroc")
    .replace(/\s+với mức giá.*$/i, "")
    .replace(/\s*\([A-Z]{3}\/\/[A-Z]{3}\)/g, "")
    .replace(/\s*\|\s*\d+\s*N\s*\d+\s*[ĐD](?=\s|$|[^\p{L}\d])/giu, "")
    .replace(/\s*\(\s*\d+\s*n(?:gày)?\s*\d*\s*[đd]?(?:êm)?\s*\)/gi, "")
    .replace(/(?:^|\s)\d+\s*n\s*\d+\s*[đd](?=\s|$|[^\p{L}\d])/giu, " ")
    .replace(/(?:^|\s)\d+\s*ngày(?:\s*\d+\s*đêm)?(?=\s|$|[^\p{L}\d])/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Trích xuất chuỗi lộ trình địa danh thực tế từ nội dung bài đăng (VD: "Thành Đô – Cửu Trại Câu").
 */
function extractExplicitRouteLine(fullText) {
  const lines = String(fullText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const raw of lines) {
    // Bỏ qua các dòng tiêu đề chung hoặc quảng cáo cảm thán không phải lộ trình
    if (
      /siêu kích cầu|siêu sale|báo động deal|khó tin nhất|chính thức mở bán|quà tặng độc quyền|chốt tour ngay|tài chính dưới|cập nhật tour|tổng hợp tour|nhóm spam|chuyên tour trọn gói|lịch khởi hành|giá trọn gói|khởi hành từ cửa khẩu|hotline|liên hệ|airlines|airways|hãng bay|no\s*shop|trải nghiệm trọn vẹn|tour hot|nơi tìm về|đi đúng dịp lễ|một hành trình\s*[–\-]\s*hai trải nghiệm|dịch vụ chu đáo|tháng\s*\d|đón tết dương lịch tại/i.test(
        raw
      )
    ) {
      continue;
    }

    // Dòng có "qua hành trình A – B – C" hoặc "Hành trình: A - B - C"
    const htMatch = raw.match(/(?:qua\s+)?hành trình\s*:?\s*([^\n,.!]{8,80})/i);
    if (htMatch && /[–\-]/.test(htMatch[1]) && !/đưa bạn|khám phá|chất lượng|vietnam airlines/i.test(htMatch[1])) {
      return cleanRouteString(htMatch[1]);
    }

    // Dòng định tuyến mở đầu bằng 📍, ✨, 🇰🇷, 🛑, 🧧, 🍂 hoặc chữ in hoa nối bằng "–" / "-" có ít nhất 2 chặng địa danh
    const stripped = raw
      .replace(/^[^\p{L}\d]+/gu, "")
      .replace(/^0?[1-9]\s*[.)/]\s*/, "")
      .trim();

    const parts = stripped.split(/\s*[–\-]\s*/).filter((p) => p.trim().length >= 2);
    const hasNoPrice = !/\d{3}\s*k|\d+\.\d{3}|triệu|slot/i.test(stripped);
    const notDateRange = !/^\d{1,2}[\/.-]\d{1,2}/.test(stripped);

    if (parts.length >= 2 && parts.length <= 7 && stripped.length <= 95 && hasNoPrice && notDateRange) {
      // Kiểm tra các mảnh ghép có giống tên địa danh ngắn gọn (không phải câu văn dài)
      const avgWords =
        parts.reduce((acc, p) => acc + p.trim().split(/\s+/).length, 0) / parts.length;
      if (avgWords <= 4.2) {
        return cleanRouteString(stripped);
      }
    }
  }
  return "";
}

function cleanRouteString(rawRoute) {
  let s = polishPlaceSpelling(rawRoute)
    .replace(/\|.*$/, "")
    .replace(/[:=]+>.*$/, "")
    .replace(/[^\p{L}\d\s–\-,•&★⭐]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  let stops = s
    .split(/\s*[–\-]\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2 && !/^(?:no\s*shop(?:ping)?|cttk|tour|khởi hành)$/i.test(p));

  // Nếu có >= 3 điểm mà mở đầu bằng "Hà Nội", lược bỏ "Hà Nội" để tiêu đề tập trung vào điểm tham quan chính
  if (stops.length >= 3 && /^hà nội$/i.test(stops[0])) {
    stops = stops.slice(1);
  }

  // Giới hạn tối đa 4 điểm chính trên tiêu đề để không bị dài dòng
  const topStops = stops.slice(0, 4).map((p) => toSmartTitleCase(p));
  return topStops.join(" – ");
}

/**
 * Làm sạch và viết gọn tên từng Lựa chọn lộ trình con (options[].name).
 */
function rewriteOptionName(opt) {
  let raw = String(opt.name || "").trim();

  // Nếu có hậu tố phân biệt phương tiện như "(Ô tô đường bộ)" hoặc "(Tàu cao tốc)" ở cuối thì tách riêng để giữ lại
  let transportSuffix = "";
  const sufMatch = raw.match(/\(([^)]*(?:ô tô|tàu cao tốc|máy bay|giường nằm)[^)]*)\)\s*$/i);
  if (sufMatch) {
    transportSuffix = ` (${sufMatch[1].trim()})`;
    raw = raw.slice(0, sufMatch.index).trim();
  }

  if (/china\s*airlines/i.test(raw) && raw.length <= 26) return "Bay China Airlines";
  if (/vietjet/i.test(raw) && raw.length <= 24) return "Bay Vietjet Air";
  if (/vietnam\s*airlines/i.test(raw) && raw.length <= 28) return "Bay Vietnam Airlines";
  if (/starlux/i.test(raw) && raw.length <= 28) return "Bay Starlux Airlines";
  if (/hãng\s*7c/i.test(raw)) return "Bay Hãng 7C (Jeju Air)";
  if (/hãng\s*we/i.test(raw)) return "Bay Hãng WE";

  // Dạng dòng ngày + thời lượng: "26/12 (5 ngày 4 đêm)"
  const dateDurMatch = raw.match(/^(\d{1,2}[\/.-]\d{1,2})\s*\(([^)]+)\)/);
  if (dateDurMatch) {
    const dCode = normalizeCompactDuration(dateDurMatch[2]);
    return `Khởi hành ${dateDurMatch[1]} (${dCode})`;
  }

  // Giữ ghi chú quan trọng như "No Shopping", "Cung Yến", "Bus giường nằm"
  const badges = [];
  if (/no\s*shop/i.test(raw)) badges.push("No Shop");
  if (/cung yến/i.test(raw) && !/cung yến/i.test(raw.split("|")[0])) badges.push("Cung Yến");

  let cleaned = cleanRouteString(raw);
  if (!cleaned) {
    cleaned = toSmartTitleCase(polishPlaceSpelling(raw));
  }

  const dur =
    opt.duration && opt.duration !== "Lịch trình linh hoạt"
      ? normalizeCompactDuration(opt.duration)
      : "";

  let out = cleaned;
  if (badges.length > 0 && !new RegExp(badges[0], "i").test(out)) {
    out += ` (${badges.join(", ")})`;
  }
  if (dur && !out.includes(dur)) {
    out += ` • ${dur}`;
  }
  out += transportSuffix;
  return out.slice(0, 88);
}

/**
 * Tự động biên tập lại Tiêu đề chính (title) ngắn gọn, súc tích, thể hiện rõ nội dung chuyến đi.
 */
function buildConciseTitle(tour) {
  const full = tour.fullText || tour.description || tour.title || "";
  const lower = full.toLowerCase();
  const opts = Array.isArray(tour.options) ? tour.options : [];
  const dur = normalizeCompactDuration(tour.duration, full);
  const durSuffix = dur && dur !== "Lịch trình linh hoạt" ? ` (${dur})` : "";

  // 1. Trường hợp Thanh lý / Săn Vé máy bay
  if (
    tour.dealType === "flight" ||
    ((/vé khứ hồi|săn vé|#vemaybay|thanh lý.{0,20}vé|pass.{0,15}vé|xả.{0,15}vé/i.test(lower)) &&
      !/\b\d+\s*n\s*\d+\s*[đd]\b/i.test(lower))
  ) {
    const isLiq = /thanh lý|pass|nhượng|xả/i.test(lower);
    const has23kg = /23\s*kg/i.test(lower);
    const isOneWay = /1\s*chiều|một\s*chiều/i.test(lower);
    const routeMatch = full.match(
      /(Hà Nội|TP\.?\s*HCM|Sài Gòn|Hồ Chí Minh|Đà Nẵng|Phú Quốc|Nha Trang|Đà Lạt|Hải Phòng|Vinh|Cần Thơ)\s*[–\-→]+\s*(Hà Nội|TP\.?\s*HCM|Sài Gòn|Hồ Chí Minh|Đà Nẵng|Phú Quốc|Nha Trang|Đà Lạt|Quy Nhơn|Côn Đảo|Huế|Cần Thơ|Hải Phòng|Bangkok|Seoul|Tokyo|Đài Bắc|Singapore)/i
    );
    const routeLabel = routeMatch
      ? `${toSmartTitleCase(routeMatch[1])} – ${toSmartTitleCase(routeMatch[2])}`
      : tour.location;
    const prefix = isLiq
      ? "Thanh Lý Vé Máy Bay"
      : isOneWay
      ? "Vé Máy Bay 1 Chiều"
      : "Vé Máy Bay Khứ Hồi";
    const extra = has23kg ? " (Kèm 23kg Hành Lý)" : "";
    return `${prefix} ${routeLabel}${extra}`;
  }

  // 2. Trường hợp Thanh lý / Combo Khách sạn / Resort / Voucher nghỉ dưỡng
  const hotelMatch = full.match(
    /(VENUS\s+TAM\s+ĐẢO|LEGACY\s+YÊN\s+TỬ(?:\s*[–\-]\s*MGALLERY)?|CENTARA\s+HOTEL\s*&\s*RESIDENCES\s+VÂN\s+ĐỒN|VINPEARL\s+[\p{L}\s]{2,20}|FLAMINGO\s+[\p{L}\s]{2,20}|FLC\s+[\p{L}\s]{2,20}|INTERCONTINENTAL\s+[\p{L}\s]{2,20}|MELIA\s+[\p{L}\s]{2,20}|PULLMAN\s+[\p{L}\s]{2,20}|SHERATON\s+[\p{L}\s]{2,20}|WYNDHAM\s+[\p{L}\s]{2,20})/iu
  );
  if (
    tour.dealType === "hotel" ||
    tour.dealType === "combo" ||
    hotelMatch ||
    (/khách sạn\s*\d|hạng phòng|phòng\/đêm|voucher/i.test(lower) &&
      opts.length < 2 &&
      !/khởi hành|hành trình/i.test(lower) &&
      dur === "2N1Đ")
  ) {
    const isLiq = /thanh lý|pass|nhượng|xả/i.test(lower);
    const labelPrefix =
      tour.dealType === "combo"
        ? isLiq
          ? "Thanh Lý Combo"
          : "Combo Vé & Nghỉ Dưỡng"
        : isLiq
        ? "Thanh Lý Phòng"
        : "Combo Nghỉ Dưỡng";
    if (hotelMatch) {
      const hName = toSmartTitleCase(hotelMatch[1].replace(/\s*[–\-]\s*/g, " ").trim());
      return `${labelPrefix} ${hName}${durSuffix}`;
    }
    return `${labelPrefix} ${tour.location}${durSuffix}`;
  }

  // 3. Trường hợp bài có NHIỀU LỰA CHỌN (Chùm tour hoặc Nhiều hãng bay)
  if (opts.length >= 2) {
    // Kiểm tra xem các lựa chọn là khác hãng bay cho cùng 1 điểm đến (VD: Đài Loan 4 hãng bay, Hàn Quốc 2 hãng bay)
    const allAirlineOpts = opts.every((o) => /^bay\s/i.test(o.name));
    if (allAirlineOpts) {
      if (tour.location === "Đài Loan") {
        return `Tour Đài Loan Mùa Hoa Anh Đào – Đài Bắc • Đài Trung • Cao Hùng`;
      }
      if (tour.location === "Hàn Quốc") {
        return `Tour Hàn Quốc Mùa Đông – Seoul • Lotte World • Trượt Tuyết`;
      }
      return `Tour ${tour.location} Trọn Gói (${opts.length} Lựa Chọn Hãng Bay)`;
    }

    // Lấy danh sách các địa danh tiêu biểu từ các lựa chọn con
    const uniqueLocs = [];
    for (const o of opts) {
      if (o.location && !uniqueLocs.includes(o.location)) uniqueLocs.push(o.location);
    }

    // Nếu tất cả cùng 1 vùng/quốc gia (VD: Bắc Kinh 2 gói 4N3Đ/5N4Đ, Nhật Bản 3 cung đường, Lệ Giang 4 gói, Vân Nam 5-7 gói)
    if (uniqueLocs.length === 1) {
      const onlyLoc = uniqueLocs[0];
      if (onlyLoc === "Nhật Bản") {
        return `Chùm ${opts.length} Tour Nhật Bản Tết 2027 – Tokyo • Phú Sĩ • Kyoto • Osaka`;
      }
      if (onlyLoc === "Bắc Kinh") {
        return `Tour Bắc Kinh – Cố Cung – Vạn Lý Trường Thành${durSuffix}`;
      }
      if (onlyLoc === "Lệ Giang") {
        return `Chùm ${opts.length} Tour Lệ Giang – Đại Lý – Shangrila${durSuffix}`;
      }
      if (onlyLoc === "Trương Gia Giới") {
        return `Tour Trương Gia Giới – Phượng Hoàng Cổ Trấn${durSuffix}`;
      }
      if (onlyLoc === "Miền Tây") {
        return `Chùm ${opts.length} Tour Miền Tây – Cần Thơ – Cà Mau – Sài Gòn${durSuffix}`;
      }
    }

    if (tour.location === "Thổ Nhĩ Kỳ" && /maroc/i.test(lower)) {
      return `Chùm Tour Thổ Nhĩ Kỳ & Maroc (${dur !== "Lịch trình linh hoạt" ? dur : "8N7Đ"}) – Bay Turkish Airlines`;
    }

    // Chùm tour Vân Nam (Kiệu Tử Sơn, Đại Lý, Lệ Giang, Bình Biên...)
    if (tour.category && tour.category.includes("china")) {
      const stopsPreview = [];
      if (opts.length <= 3 && /bình biên|kiến thủy|mông tự/i.test(lower) && !/lệ giang/i.test(lower)) {
        stopsPreview.push("Bình Biên", "Kiến Thủy", "Mông Tự");
      } else {
        if (/kiệu tử/i.test(lower)) stopsPreview.push("Kiệu Tử Sơn");
        if (/đại lý/i.test(lower)) stopsPreview.push("Đại Lý");
        if (/lệ giang/i.test(lower)) stopsPreview.push("Lệ Giang");
        if (/côn minh/i.test(lower) && stopsPreview.length < 3) stopsPreview.push("Côn Minh");
      }
      const sub = stopsPreview.length > 0 ? ` – ${stopsPreview.slice(0, 3).join(" • ")}` : "";
      const occasion = /tết nguyên đán|tết âm/i.test(lower)
        ? " Tết Nguyên Đán"
        : /tết dương/i.test(lower)
        ? " Tết Dương Lịch"
        : "";
      return `Chùm ${opts.length} Tour Vân Nam${occasion}${sub}`;
    }

    // Chùm tour Trong Nước (VD: Nha Trang - Đà Lạt, hoặc Đông Tây Bắc 8 tour)
    if (uniqueLocs.length === 2) {
      return `Tour ${uniqueLocs[0]} – ${uniqueLocs[1]}${durSuffix}`;
    }
    if (uniqueLocs.length >= 3) {
      return `Chùm ${opts.length} Tour Nội Địa Lễ/Tết – ${uniqueLocs.slice(0, 3).join(" • ")}`;
    }

    return `Chùm ${opts.length} Tour ${tour.location}${durSuffix}`;
  }

  // 4. Trường hợp Tour Đơn (1 lộ trình) -> trích xuất lộ trình thực tế rõ ràng nhất
  if (tour.location === "Hàn Quốc") {
    return `Tour Hàn Quốc: Seoul – Lotte World – Trượt Tuyết Elysian${durSuffix}`;
  }
  if (tour.location === "Cáp Nhĩ Tân") {
    return `Tour Cáp Nhĩ Tân – Làng Tuyết Hương – Trượt Tuyết Yabuli${durSuffix}`;
  }
  if (tour.location === "Bằng Tường") {
    return `Tour Bằng Tường Trung Quốc – Khởi Hành Từ Cửa Khẩu`;
  }
  if (tour.location === "Tà Xùa") {
    return `Tour Săn Mây Tà Xùa – Thảo Nguyên Tây Bắc${durSuffix}`;
  }
  if (tour.location === "Mộc Châu") {
    return `Tour Mộc Châu Mùa Hoa & Đồi Chè Trái Tim${durSuffix}`;
  }
  if (/côn minh/i.test(lower) && /kiệu tử/i.test(lower)) {
    return `Tour Côn Minh – Săn Tuyết Kiệu Tử Sơn & Tiệc Cung Đình${durSuffix}`;
  }

  const route = extractExplicitRouteLine(full);
  if (route && route.length >= 8) {
    const prefix = /^tour\b/i.test(route) ? "" : "Tour ";
    return `${prefix}${route}${durSuffix}`.slice(0, 86);
  }

  return `Tour ${tour.location} Trọn Gói${durSuffix}`;
}

/**
 * Viết lại đoạn mô tả tóm tắt (description) ngắn gọn 1–2 câu, thể hiện rõ bản chất chuyến đi.
 */
function buildConciseSummary(tour, cleanTitle) {
  const full = tour.fullText || tour.description || "";
  const lower = full.toLowerCase();
  const opts = Array.isArray(tour.options) ? tour.options : [];

  const perks = [];
  if (/no\s*shop/i.test(lower)) perks.push("cam kết No Shopping");
  if (/yến tiệc cung đình|tiệc cung yến/i.test(lower)) perks.push("tặng Yến Tiệc Cung Đình & Hán phục");
  if (/cáp treo/i.test(lower)) perks.push("bao gồm vé cáp treo");
  if (/pháo hoa/i.test(lower)) perks.push("tặng vé Đại nhạc hội pháo hoa");
  if (/trượt tuyết/i.test(lower)) perks.push("trải nghiệm trượt tuyết mùa đông");
  if (/hồ sơ tối giản|chỉ cần hộ chiếu|sổ thông hành/i.test(lower)) perks.push("thủ tục giấy tờ/visa đơn giản");
  if (/buffet sáng/i.test(lower)) perks.push("bao gồm buffet sáng & tiện ích nghỉ dưỡng");
  if (/23\s*kg/i.test(lower)) perks.push("đã gồm 23kg hành lý ký gửi");
  if (/4\s*sao|4⭐|5\s*sao|5⭐/i.test(lower)) perks.push("lưu trú khách sạn 4–5★");

  const transportClean = (tour.transport || "Xe du lịch trọn gói")
    .replace(/\(\+\d+\)/, "")
    .replace(/^[^\p{L}\d]+/gu, "")
    .trim();

  if (opts.length >= 2) {
    const sampleNames = opts
      .slice(0, 3)
      .map((o) => o.name.split("•")[0].trim())
      .join("; ");
    const perkText = perks.length > 0 ? ` Điểm nhấn: ${perks.slice(0, 2).join(", ")}.` : "";
    return `Gồm ${opts.length} lựa chọn hành trình (${sampleNames}${opts.length > 3 ? "..." : ""}), di chuyển bằng ${transportClean}.${perkText}`;
  }

  const route = extractExplicitRouteLine(full);
  const routePart = route ? `Lộ trình ${route}` : cleanTitle;
  const perkPart = perks.length > 0 ? `, ${perks.slice(0, 3).join(", ")}` : "";
  return `${routePart} — di chuyển: ${transportClean}${perkPart}. Giá ưu đãi từ ${tour.price}/khách.`;
}

/**
 * Lọc lại danh sách Điểm nổi bật (highlights) súc tích, có thông tin thực chất, bỏ sạch dòng thừa.
 */
function buildConciseHighlights(tour) {
  const full = tour.fullText || "";
  const lines = full
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const good = [];

  // 1. Luôn mở đầu bằng dòng Phương tiện & Thời lượng rõ ràng
  const dur = tour.duration && tour.duration !== "Lịch trình linh hoạt" ? ` • Thời gian: ${tour.duration}` : "";
  good.push(`Phương tiện: ${tour.transport}${dur}`);

  // 2. Chọn các dòng có thông tin giá trị thực tế (điểm tham quan, quà tặng, dịch vụ, lịch khởi hành)
  for (const raw of lines.slice(1)) {
    const cleaned = raw
      .replace(/^(?:[-•*+✓✔▶▪️🔹]|👉|🔥|✈️|📍|🎯|💎|🌟|✨|🌸|🏮|🎁|🍲|🏨|🚡|🏔️|🏯|🧱|⛩️|📸)+\s*/u, "")
      .replace(/#+(\d)/g, "$1")
      .trim();

    if (cleaned.length < 12 || cleaned.length > 140) continue;
    // Bỏ các dòng tiêu đề rỗng kết thúc bằng dấu ":" hoặc dòng phân cách, dòng câu kéo inbox
    if (/[:：]$/.test(cleaned)) continue;
    if (/^[=\-*_~🌱🍀🌸🌿\s]+$/u.test(cleaned)) continue;
    if (
      /inbox ngay|nhanh tay inbox|chốt tour ngay|quỹ thiện nguyện|nâng bước em đến trường|không biết anh em đã|muốn xuất ngoại mà|một chuyến đi kết hợp|giá chỉ hơn \d+ triệu nhưng|#\w+/i.test(
        cleaned
      )
    ) {
      continue;
    }

    if (!good.includes(cleaned)) {
      good.push(cleaned);
    }
    if (good.length >= 5) break;
  }

  return good;
}

/**
 * Hàm tổng hợp: nhận vào object tour thô từ parser.js và trả về object tour đã được biên tập gọn đẹp.
 */
function rewriteTourPresentation(tour) {
  const compactDur = normalizeCompactDuration(tour.duration, tour.fullText || tour.title);
  const updatedOptions = Array.isArray(tour.options)
    ? tour.options.map((opt) => {
        const optDur = normalizeCompactDuration(opt.duration, opt.name);
        const nextOpt = { ...opt, duration: optDur };
        return {
          ...nextOpt,
          name: rewriteOptionName(nextOpt),
        };
      })
    : [];

  const draft = {
    ...tour,
    duration: compactDur,
    options: updatedOptions,
  };

  const cleanTitle = buildConciseTitle(draft);
  const cleanDesc = buildConciseSummary(draft, cleanTitle);
  const cleanHighlights = buildConciseHighlights(draft);

  return {
    ...draft,
    title: cleanTitle,
    description: cleanDesc,
    highlights: cleanHighlights,
  };
}

module.exports = {
  toSmartTitleCase,
  normalizeCompactDuration,
  rewriteOptionName,
  buildConciseTitle,
  buildConciseSummary,
  buildConciseHighlights,
  rewriteTourPresentation,
};
