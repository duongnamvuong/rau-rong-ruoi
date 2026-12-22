/**
 * GOOGLE APPS SCRIPT — ĐỒNG BỘ BÁO CÁO TOUR ROSE RONG RUỔI LÊN GOOGLE TRANG TÍNH ONLINE
 *
 * HƯỚNG DẪN CÀI ĐẶT (CHỈ LÀM 1 LẦN, MẤT 1 PHÚT):
 * 1. Tạo 1 file Google Trang tính mới (sheets.new), đặt tên VD: "Theo Dõi Tour Rose Rong Ruổi".
 * 2. Bấm nút "Chia sẻ" (Share) góc trên phải -> chọn "Bất kỳ ai có đường liên kết" -> quyền "Người xem"
 *    (để nhiều người vào link xem trực tiếp được).
 * 3. Trên thanh menu Google Trang tính, chọn: Tiện ích mở rộng (Extensions) -> Apps Script.
 * 4. Xóa toàn bộ code mẫu trong khung soạn thảo, dán toàn bộ nội dung file này vào và bấm Lưu (Ctrl+S).
 * 5. Bấm "Triển khai" (Deploy) -> "Triển khai mới" (New deployment):
 *    - Loại: Ứng dụng web (Web app)
 *    - Thực thi với tư cách: Tôi (Me)
 *    - Ai có quyền truy cập: Bất kỳ ai (Anyone)
 *    -> Bấm "Triển khai" (cấp quyền nếu Google hỏi).
 * 6. Copy đường link "Ứng dụng web" (dạng https://script.google.com/macros/s/.../exec)
 *    dán vào trường "googleSheetWebhookUrl" trong file tool-config.json trên máy tính.
 */

const SPREADSHEET_ID = "1E4nK4yS537l7NpVU2Ac1V-kF06_yricFZwfsH_XVkEU";
const SHEET_NAME = "Theo Dõi Tour";

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      service: "Rose Rong Ruoi - Google Sheets Tour Sync",
      spreadsheetId: SPREADSHEET_ID,
      time: new Date().toISOString(),
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const payload = JSON.parse(raw);
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const updatedAt = payload.updatedAt || Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm:ss");

    const ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_NAME);
    }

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

    const values = [headers];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      values.push([
        r.tourCode || ("RR-" + String(i + 1).padStart(3, "0")),
        r.title || "",
        r.location || "",
        r.departureDate || "",
        r.price || "",
        r.sourceGroup || "",
        r.senderName || "",
        r.postedDate || "",
        r.postedTime || "",
        r.expiresDate || "",
        r.status || "",
        r.updatedAt || updatedAt,
        r.id || "",
      ]);
    }

    sheet.clearContents();
    sheet.clearFormats();

    const numRows = values.length;
    const numCols = headers.length;
    const fullRange = sheet.getRange(1, 1, numRows, numCols);
    fullRange.setValues(values);
    fullRange.setFontFamily("Arial").setFontSize(10).setVerticalAlignment("middle");

    // Định dạng dòng tiêu đề
    const headerRange = sheet.getRange(1, 1, 1, numCols);
    headerRange
      .setBackground("#0f766e")
      .setFontColor("#ffffff")
      .setFontWeight("bold")
      .setHorizontalAlignment("center");
    sheet.setRowHeight(1, 32);
    sheet.setFrozenRows(1);

    if (numRows > 1) {
      // Định dạng cột Mã Tour nổi bật để dễ đối chiếu (Ctrl+F)
      sheet
        .getRange(2, 1, numRows - 1, 1)
        .setFontWeight("bold")
        .setFontColor("#0f766e")
        .setHorizontalAlignment("center")
        .setBackground("#f0fdfa");

      // Màu xen kẽ & màu trạng thái
      const bgColors = [];
      const statusColors = [];
      const statusWeights = [];
      for (let i = 1; i < values.length; i++) {
        const isEven = i % 2 === 0;
        const rowBg = isEven ? "#f8fafc" : "#ffffff";
        bgColors.push(Array(numCols - 1).fill(rowBg));

        const st = String(values[i][10] || "").toLowerCase();
        if (st.indexOf("xóa") !== -1 || st.indexOf("đóng") !== -1) {
          statusColors.push(["#dc2626"]);
        } else {
          statusColors.push(["#0f766e"]);
        }
        statusWeights.push(["bold"]);
      }

      sheet.getRange(2, 2, numRows - 1, numCols - 1).setBackgrounds(bgColors);
      sheet.getRange(2, 11, numRows - 1, 1).setFontColors(statusColors).setFontWeights(statusWeights);
      sheet.getRange(2, 2, numRows - 1, 1).setWrap(true);
      sheet.getRange(2, 4, numRows - 1, 1).setWrap(true);
      sheet.getRange(2, 6, numRows - 1, 1).setWrap(true);
    }

    // Độ rộng cột gọn đẹp để xem dễ trên cả máy tính lẫn điện thoại
    const widths = [95, 320, 120, 150, 115, 220, 165, 95, 85, 95, 195, 145, 130];
    widths.forEach(function (w, idx) {
      sheet.setColumnWidth(idx + 1, w);
    });

    // Bật bộ lọc tự động trên dòng tiêu đề
    const existingFilter = sheet.getFilter();
    if (existingFilter) existingFilter.remove();
    fullRange.createFilter();

    return ContentService.createTextOutput(
      JSON.stringify({
        ok: true,
        syncedRows: rows.length,
        sheetUrl: ss.getUrl(),
        updatedAt: updatedAt,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({
        ok: false,
        error: String(err && err.message ? err.message : err),
      })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
