# Rose Rong Ruổi — Web Bio Du Lịch & Bot Tự Động Zalo

- **Trang Web Bio Công Khai (TikTok Bio)**: https://duongnamvuong.github.io/rau-rong-ruoi/
- **Hotline / Zalo tự động thay thế**: `0936 806 488` (`https://zalo.me/0936806488`)
- **TikTok**: https://www.tiktok.com/@rose.rongruoi

## 1. Tính năng tự động của Bot
- Tự lọc thẻ phân loại **`du lịch`** trên Zalo Web (gồm 4 nhóm đối tác: `TOUR GIỜ CHÓT`, `NỘI ĐỊA - CTV`, `ĐỐI TÁC EM KHÁNH`, `VÂN NAM TOUR`) và tự cuộn ngược đọc cả tin nhắn cũ còn hạn lẫn tin mới mỗi **5 phút/lần**.
- Tự động đổi mọi SĐT và link `zalo.me` gốc sang **`0936 806 488`**.
- Tự động phân loại vào **Tour Trong Nước**, **Tour Trung Quốc**, **Tour Châu Âu**, **Quốc Tế Khác**, chống đăng trùng xuyên nhóm, và gắn thêm bộ ảnh + video review điểm đến.
- Tự động xóa tour khỏi web khi **qua ngày khởi hành** hoặc khi trong nhóm **báo hết chỗ / đóng tour**.
- Tự động ghi báo cáo thời gian thực ra file Excel (`tour-tracking.csv`) và Word (`tour-tracking.doc`), đồng thời **`git push`** cập nhật thẳng lên GitHub Pages.

## 2. Các lệnh sử dụng
- **Chạy bot tự động ngầm (khuyên dùng)**: nhấp đúp `start-bot.bat` (hoặc `npm run start:bg`)
- **Mở cửa sổ Zalo Web hiện hình (khi cần quét lại mã QR)**: `npm start`
- **Quét 1 lần rồi thoát**: `node zalo-monitor.js --once --headless`
- **Chạy kiểm thử bộ lọc**: `npm test`
