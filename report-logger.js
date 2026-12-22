const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT_DIR = __dirname;
const ENV_PATH = path.join(ROOT_DIR, ".env");

function formatDateVN(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatTimeVN(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mi}:${ss}`;
}

function csvEscape(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ");
  if (s.includes(",") || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function loadLogHistory(outputDir) {
  const logPath = path.join(outputDir, "tour-log.json");
  if (!fs.existsSync(logPath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(logPath, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function parseCodeNumber(code) {
  const m = String(code || "").match(/^RR-(\d+)$/i);
  return m ? Number(m[1]) : 0;
}

function formatTourCode(num) {
  return `RR-${String(num).padStart(3, "0")}`;
}

/**
 * Gán Mã Tour cố định (RR-001, RR-002, ...) cho mọi tour dựa trên lịch sử tour-log.json
 * để mã không bao giờ bị nhảy số khi có tour mới thêm vào, giúp đối chiếu 1-1 giữa tin nhắn khách & Google Trang tính.
 */
function assignTourCodes(activeTours, outputDir) {
  const history = loadLogHistory(outputDir);
  const codeById = new Map();
  let maxSeq = 0;

  for (const item of history) {
    if (item && item.id && item.tourCode) {
      codeById.set(item.id, item.tourCode);
      const n = parseCodeNumber(item.tourCode);
      if (n > maxSeq) maxSeq = n;
    }
  }

  for (const t of activeTours || []) {
    if (t && t.id && t.tourCode) {
      if (!codeById.has(t.id)) codeById.set(t.id, t.tourCode);
      const n = parseCodeNumber(t.tourCode);
      if (n > maxSeq) maxSeq = n;
    }
  }

  return (activeTours || []).map((t) => {
    if (!t || !t.id) return t;
    let code = codeById.get(t.id) || t.tourCode;
    if (!code) {
      maxSeq += 1;
      code = formatTourCode(maxSeq);
      codeById.set(t.id, code);
    }
    return { ...t, tourCode: code };
  });
}

function loadSheetWebhookUrl(cfg = null) {
  if (cfg && cfg.googleSheetWebhookUrl) return String(cfg.googleSheetWebhookUrl).trim();
  if (process.env.GOOGLE_SHEET_WEBHOOK_URL) return String(process.env.GOOGLE_SHEET_WEBHOOK_URL).trim();

  // Đọc từ tool-config.json nếu không truyền cfg
  const cfgPath = path.join(ROOT_DIR, "tool-config.json");
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (parsed && parsed.googleSheetWebhookUrl) {
        return String(parsed.googleSheetWebhookUrl).trim();
      }
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(ENV_PATH)) {
    try {
      const envContent = fs.readFileSync(ENV_PATH, "utf8");
      const m = envContent.match(/^GOOGLE_SHEET_WEBHOOK_URL\s*=\s*(.+)$/m);
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    } catch {
      // ignore
    }
  }
  return "";
}

function computeRowsHash(rows) {
  const stable = (rows || []).map((r) => [
    r.tourCode,
    r.id,
    r.title,
    r.location,
    r.departureDate,
    r.price,
    r.sourceGroup,
    r.senderName,
    r.expiresDate,
    r.status,
  ]);
  return crypto.createHash("md5").update(JSON.stringify(stable)).digest("hex");
}

/**
 * Đẩy toàn bộ bảng theo dõi tour lên Google Trang tính online thông qua Google Apps Script Web App.
 */
async function syncReportToGoogleSheet(rows, { outputDir = ROOT_DIR, cfg = null, force = false } = {}) {
  const webhookUrl = loadSheetWebhookUrl(cfg);
  if (!webhookUrl) {
    return { synced: false, reason: "missing_webhook_url" };
  }

  const statePath = path.join(outputDir, ".sheet-sync-state.json");
  const nextHash = computeRowsHash(rows);

  if (!force && fs.existsSync(statePath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (prev && prev.hash === nextHash && prev.webhookUrl === webhookUrl) {
        return { synced: true, skipped: true, reason: "unchanged" };
      }
    } catch {
      // ignore corrupt state
    }
  }

  try {
    const nowStr = `${formatDateVN(new Date())} ${formatTimeVN(new Date())}`;
    const res = await fetch(webhookUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "syncTours",
        updatedAt: nowStr,
        rows,
      }),
      signal: AbortSignal.timeout(20000),
    });

    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Google Apps Script đôi khi trả HTML khi chưa cấp quyền Anyone
    }

    if (!res.ok || (parsed && parsed.ok === false)) {
      const errMsg = (parsed && parsed.error) || `HTTP ${res.status}`;
      console.warn(`[Google Sheets] Đồng bộ thất bại: ${errMsg}`);
      return { synced: false, error: errMsg };
    }

    safeWrite(
      statePath,
      JSON.stringify({ hash: nextHash, webhookUrl, syncedAt: new Date().toISOString() }, null, 2)
    );
    console.log(
      `[Google Sheets] Đã đồng bộ ${rows.length} tour lên Google Trang tính online!${
        parsed && parsed.sheetUrl ? ` (${parsed.sheetUrl})` : ""
      }`
    );
    return { synced: true, count: rows.length, sheetUrl: parsed?.sheetUrl || "" };
  } catch (err) {
    console.warn(`[Google Sheets] Không thể kết nối Google Trang tính: ${err.message}`);
    return { synced: false, error: err.message };
  }
}

/**
 * Cập nhật lịch sử log theo thời gian thực (có Mã Tour cố định RR-001...),
 * xuất bản sao Excel (.csv) và tự động đồng bộ lên Google Trang tính online (thay cho tour-tracking.doc).
 */
async function updateRealTimeReports(activeTours, deletedEvents = [], outputDir, cfg = null) {
  const history = loadLogHistory(outputDir);
  const byId = new Map();
  let maxSeq = 0;

  for (const item of history) {
    if (!item || !item.id) continue;
    const n = parseCodeNumber(item.tourCode);
    if (n > maxSeq) maxSeq = n;
    byId.set(item.id, item);
  }

  for (const t of activeTours || []) {
    if (!t || !t.id) continue;
    const n = parseCodeNumber(t.tourCode);
    if (n > maxSeq) maxSeq = n;
    const existing = byId.get(t.id);
    if (existing && !existing.tourCode && t.tourCode) {
      existing.tourCode = t.tourCode;
    }
  }

  // Đảm bảo mọi bản ghi cũ trong tour-log.json (không nằm trong activeTours) đều có Mã Tour cố định
  for (const item of byId.values()) {
    if (!item.tourCode) {
      maxSeq += 1;
      item.tourCode = formatTourCode(maxSeq);
    }
  }

  for (const t of activeTours || []) {
    const created = t.createdAt ? new Date(t.createdAt) : new Date();
    const existing = byId.get(t.id);
    let tourCode = (existing && existing.tourCode) || t.tourCode;
    if (!tourCode) {
      maxSeq += 1;
      tourCode = formatTourCode(maxSeq);
    }
    t.tourCode = tourCode;

    byId.set(t.id, {
      tourCode,
      id: t.id,
      title: t.title,
      location: t.location,
      departureDate: t.departureDate || (existing && existing.departureDate) || "",
      price: t.price,
      sourceGroup: t.sourceGroup || "Nhóm Du lịch",
      senderName: t.senderName || "Không rõ người đăng",
      postedDate: t.postedDate || formatDateVN(created),
      postedTime: t.postedTime || formatTimeVN(created),
      expiresDate: t.expiresAt ? formatDateVN(t.expiresAt) : "",
      status: "Đang hiển thị trên Web",
      updatedAt: `${formatDateVN(new Date())} ${formatTimeVN(new Date())}`,
      ...(existing ? { postedDate: existing.postedDate, postedTime: existing.postedTime } : {}),
    });
  }

  for (const del of deletedEvents || []) {
    const existing = byId.get(del.id);
    const nowStr = `${formatDateVN(new Date())} ${formatTimeVN(new Date())}`;
    if (existing) {
      existing.status = del.reason || "Đã tự động xóa";
      existing.updatedAt = nowStr;
    } else {
      const created = del.createdAt ? new Date(del.createdAt) : new Date();
      let tourCode = del.tourCode;
      if (!tourCode) {
        maxSeq += 1;
        tourCode = formatTourCode(maxSeq);
      }
      byId.set(del.id, {
        tourCode,
        id: del.id,
        title: del.title,
        location: del.location || "",
        departureDate: del.departureDate || "",
        price: del.price || "",
        sourceGroup: del.sourceGroup || "Nhóm Du lịch",
        senderName: del.senderName || "Không rõ người đăng",
        postedDate: del.postedDate || formatDateVN(created),
        postedTime: del.postedTime || formatTimeVN(created),
        expiresDate: del.expiresAt ? formatDateVN(del.expiresAt) : "",
        status: del.reason || "Đã tự động xóa",
        updatedAt: nowStr,
      });
    }
  }

  // Sắp xếp: Tour đang hiển thị lên trước, sau đó theo Mã Tour mới nhất giảm dần để dễ theo dõi
  const rows = Array.from(byId.values()).sort((a, b) => {
    const aActive = !String(a.status || "").toLowerCase().includes("xóa");
    const bActive = !String(b.status || "").toLowerCase().includes("xóa");
    if (aActive !== bActive) return aActive ? -1 : 1;
    return parseCodeNumber(b.tourCode) - parseCodeNumber(a.tourCode);
  });

  // 1. Lưu JSON gốc (lưu vĩnh viễn Mã Tour để không bao giờ nhảy mã)
  fs.writeFileSync(path.join(outputDir, "tour-log.json"), JSON.stringify(rows, null, 2), "utf8");

  // 2. Xuất bản sao dự phòng Excel (.csv UTF-8 BOM mở chuẩn tiếng Việt)
  const headers = [
    "Mã Tour",
    "Chuyến đi / Tên Tour",
    "Địa điểm",
    "Ngày khởi hành",
    "Giá",
    "Nhóm chat Zalo",
    "Người đăng (Đối tác)",
    "Ngày đăng",
    "Giờ đăng",
    "Hết hạn",
    "Trạng thái trên Web",
    "Cập nhật lúc",
    "ID Hệ thống",
  ];

  const csvLines = [
    headers.map(csvEscape).join(","),
    ...rows.map((r) =>
      [
        r.tourCode,
        r.title,
        r.location,
        r.departureDate || "",
        r.price,
        r.sourceGroup,
        r.senderName,
        r.postedDate,
        r.postedTime,
        r.expiresDate,
        r.status,
        r.updatedAt,
        r.id,
      ]
        .map(csvEscape)
        .join(",")
    ),
  ];

  safeWrite(path.join(outputDir, "tour-tracking.csv"), "\uFEFF" + csvLines.join("\r\n"));

  // 3. Đồng bộ tự động lên Google Trang tính online (thay cho file tour-tracking.doc cục bộ)
  const sheetRes = await syncReportToGoogleSheet(rows, { outputDir, cfg });
  return { rows, sheet: sheetRes };
}

function safeWrite(filePath, content) {
  try {
    fs.writeFileSync(filePath, content, "utf8");
  } catch (err) {
    if (err.code === "EBUSY" || err.code === "EPERM") {
      console.warn(
        `[Report] File "${path.basename(filePath)}" đang được mở bởi chương trình khác, sẽ tự cập nhật lại ở chu kỳ tiếp theo.`
      );
    } else {
      throw err;
    }
  }
}

// CLI tiện dụng: node report-logger.js --sync-sheet
if (require.main === module) {
  const force = process.argv.includes("--sync-sheet") || process.argv.includes("--force");
  const rows = loadLogHistory(ROOT_DIR);
  if (rows.length === 0) {
    console.log("Chưa có dữ liệu trong tour-log.json để đồng bộ.");
    process.exit(0);
  }
  syncReportToGoogleSheet(rows, { outputDir: ROOT_DIR, force }).then((res) => {
    if (!res.synced && res.reason === "missing_webhook_url") {
      console.log(
        "Chưa cấu hình googleSheetWebhookUrl trong tool-config.json (xem hướng dẫn đầu file google-apps-script.gs)."
      );
    } else {
      console.log("Kết quả đồng bộ Google Trang tính:", res);
    }
  });
}

module.exports = {
  formatDateVN,
  formatTimeVN,
  assignTourCodes,
  syncReportToGoogleSheet,
  updateRealTimeReports,
};
