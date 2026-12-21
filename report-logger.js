const fs = require("fs");
const path = require("path");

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

function htmlEscape(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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

/**
 * Cập nhật lịch sử log theo thời gian thực và xuất ngay ra file Excel (.csv UTF-8 BOM) & Word (.doc).
 */
function updateRealTimeReports(activeTours, deletedEvents = [], outputDir) {
  const history = loadLogHistory(outputDir);
  const byId = new Map(history.map((item) => [item.id, item]));

  for (const t of activeTours) {
    const created = t.createdAt ? new Date(t.createdAt) : new Date();
    const existing = byId.get(t.id);
    byId.set(t.id, {
      id: t.id,
      title: t.title,
      location: t.location,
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

  for (const del of deletedEvents) {
    const existing = byId.get(del.id);
    const nowStr = `${formatDateVN(new Date())} ${formatTimeVN(new Date())}`;
    if (existing) {
      existing.status = del.reason || "Đã tự động xóa";
      existing.updatedAt = nowStr;
    } else {
      const created = del.createdAt ? new Date(del.createdAt) : new Date();
      byId.set(del.id, {
        id: del.id,
        title: del.title,
        location: del.location || "",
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

  const rows = Array.from(byId.values()).reverse();

  // 1. Lưu JSON gốc
  fs.writeFileSync(
    path.join(outputDir, "tour-log.json"),
    JSON.stringify(rows, null, 2),
    "utf8"
  );

  // 2. Xuất file Excel (.csv UTF-8 BOM mở chuẩn tiếng Việt trong Excel)
  const headers = [
    "STT",
    "Chuyến đi / Tên Tour",
    "Địa điểm",
    "Giá",
    "Nhóm chat Zalo",
    "Người đăng (Của ai)",
    "Ngày đăng",
    "Giờ đăng",
    "Ngày khởi hành / Hết hạn",
    "Trạng thái trên Web",
    "Cập nhật lúc",
  ];

  const csvLines = [
    headers.map(csvEscape).join(","),
    ...rows.map((r, idx) =>
      [
        idx + 1,
        r.title,
        r.location,
        r.price,
        r.sourceGroup,
        r.senderName,
        r.postedDate,
        r.postedTime,
        r.expiresDate,
        r.status,
        r.updatedAt,
      ]
        .map(csvEscape)
        .join(",")
    ),
  ];

  safeWrite(
    path.join(outputDir, "tour-tracking.csv"),
    "\uFEFF" + csvLines.join("\r\n")
  );

  // 3. Xuất file Word (.doc) trình bày bảng đẹp, mở trực tiếp bằng Microsoft Word
  const wordHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="UTF-8" />
<title>Báo cáo Tour Zalo Thời Gian Thực</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11pt; color: #1e293b; }
  h2 { color: #0f766e; margin-bottom: 4px; }
  p.sub { color: #64748b; font-size: 9.5pt; margin-top: 0; }
  table { border-collapse: collapse; width: 100%; margin-top: 12px; font-size: 9.5pt; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #0f766e; color: #ffffff; }
  tr:nth-child(even) { background: #f8fafc; }
  .active { color: #0f766e; font-weight: bold; }
  .deleted { color: #dc2626; font-weight: bold; }
</style>
</head>
<body>
  <h2>BÁO CÁO THEO DÕI TOUR ZALO (THỜI GIAN THỰC)</h2>
  <p class="sub">Cập nhật lần cuối: ${formatDateVN(new Date())} lúc ${formatTimeVN(new Date())} | Tổng số bản ghi: ${rows.length}</p>
  <table>
    <thead>
      <tr>
        <th>STT</th>
        <th>Chuyến đi / Tour</th>
        <th>Nhóm chat Zalo</th>
        <th>Người đăng</th>
        <th>Ngày đăng</th>
        <th>Giờ đăng</th>
        <th>Giá</th>
        <th>Hết hạn</th>
        <th>Trạng thái</th>
      </tr>
    </thead>
    <tbody>
      ${rows
        .map(
          (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${htmlEscape(r.title)}</td>
        <td>${htmlEscape(r.sourceGroup)}</td>
        <td>${htmlEscape(r.senderName)}</td>
        <td>${htmlEscape(r.postedDate)}</td>
        <td>${htmlEscape(r.postedTime)}</td>
        <td>${htmlEscape(r.price)}</td>
        <td>${htmlEscape(r.expiresDate)}</td>
        <td class="${r.status.includes("xóa") ? "deleted" : "active"}">${htmlEscape(r.status)}</td>
      </tr>`
        )
        .join("\n")}
    </tbody>
  </table>
</body>
</html>`;

  safeWrite(path.join(outputDir, "tour-tracking.doc"), wordHtml);
}

function safeWrite(filePath, content) {
  try {
    fs.writeFileSync(filePath, content, "utf8");
  } catch (err) {
    if (err.code === "EBUSY" || err.code === "EPERM") {
      console.warn(
        `[Report] File "${path.basename(filePath)}" đang được mở bởi Excel/Word, sẽ tự cập nhật lại ở chu kỳ tiếp theo.`
      );
    } else {
      throw err;
    }
  }
}

module.exports = {
  formatDateVN,
  formatTimeVN,
  updateRealTimeReports,
};
