# Tool Auto Travel & Mobile Bio Du Lịch

Hệ thống gồm 2 phần:
1. **Trang Web Bio Du Lịch (Mobile-First)**: `index.html`, `styles.css`, `config.js`, `app.js` — hiển thị tour/combo quảng cáo, mã ưu đãi, form tư vấn và **bong bóng chat Zalo `0936 806 488`**.
2. **Tool tự động theo dõi nhóm Zalo theo thẻ phân loại `Du lịch`**: `zalo-monitor.js`, `parser.js`, `tool-config.json`.

## Tính năng tự động
- Tự lọc các nhóm thuộc thẻ phân loại **Du lịch** trên Zalo Web.
- Tự động đổi toàn bộ **SĐT** và **link Zalo** trong bài tour gốc sang **`0936 806 488`** và **`https://zalo.me/0936806488`**.
- Tự động **xóa tour khỏi web** khi qua ngày khởi hành/hết hạn hoặc khi nhóm báo đóng tour/hết chỗ.

## Cách cài đặt & chạy tool
```powershell
npm install
npx playwright install chromium
npm start
```
- Lần đầu chạy, quét mã QR trên cửa sổ Zalo Web vừa mở (phiên đăng nhập được lưu tại thư mục `zalo-session`).
- Chạy kiểm tra tự động bộ lọc & đổi số: `npm test`
- Dọn dẹp nhanh tour hết hạn: `npm run cleanup`
