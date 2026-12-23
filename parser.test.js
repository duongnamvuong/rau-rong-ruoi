const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  replaceContacts,
  isClosedMessage,
  isTourPost,
  detectFlightHotelDeal,
  extractDepartureDateLabel,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
} = require("./parser");
const { assignTourCodes, updateRealTimeReports } = require("./report-logger");
const { enrichTourMedia } = require("./media-enricher");
const {
  buildTikTokCaption,
  seedExistingToursIfNeeded,
  isAlreadyPostedToTikTok,
  markPostedToTikTok,
  loadPostedState,
} = require("./tiktok-poster");
const { attachAdjacentGroupPhotos } = require("./zalo-monitor");
const { isValidImageBuffer } = require("./ai-assistant");

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "tool-config.json"), "utf8"));

// 1. Test đổi SĐT & link Zalo sang 0936 806 488
const sampleMsg = `
COMBO PHÚ QUỐC 3N2Đ RESORT 5 SAO GIÁ CHỈ 3.590.000đ
Khởi hành: 28/12/2026
- Vé máy bay khứ hồi + 2 đêm resort sát biển
- Liên hệ đặt tour: 0912.345.678 hoặc +84 988-777-666
- Zalo tư vấn: https://zalo.me/0912345678
`;

const rewritten = replaceContacts(sampleMsg, cfg);
assert(!rewritten.includes("0912.345.678"), "SĐT cũ phải bị thay thế");
assert(!rewritten.includes("988-777-666"), "SĐT +84 cũ phải bị thay thế");
assert(!rewritten.includes("0912345678"), "Link Zalo cũ phải bị thay thế");
assert(rewritten.includes("0936 806 488"), "Phải chứa SĐT mới 0936 806 488");
assert(rewritten.includes("https://zalo.me/0936806488"), "Phải chứa link Zalo mới");

// 2. Test nhận diện bài tour & trích xuất ngày hết hạn
assert.strictEqual(isTourPost(sampleMsg, cfg), true);
const now = new Date("2026-12-21T10:00:00Z");
const parsed = parseTourMessage(
  {
    text: sampleMsg,
    groupName: "Hội Săn Tour Du Lịch",
    senderName: "Nguyễn Lan Anh",
    postedTime: "22:15",
  },
  cfg,
  now
);
assert.strictEqual(parsed.location, "Phú Quốc");
assert.strictEqual(parsed.duration, "3N2Đ");
assert.strictEqual(parsed.contactPhone, "0936 806 488");
assert.strictEqual(parsed.senderName, "Nguyễn Lan Anh");
assert.strictEqual(parsed.postedTime, "22:15");
assert(parsed.expiresAt.startsWith("2026-12-28"), "Phải nhận diện ngày khởi hành 28/12/2026");

// 3. Test tự động xóa tour hết hạn
const expiredTour = {
  ...parsed,
  id: "expired-1",
  expiresAt: "2026-12-20T23:59:59.000Z",
};
const activeTours = pruneExpiredTours([parsed, expiredTour], now.getTime());
assert.strictEqual(activeTours.length, 1);
assert.strictEqual(activeTours[0].id, parsed.id);

// 4. Test tự động xóa tour khi nhóm báo hết chỗ / đóng tour
const closeMsg = "Thông báo: Combo Phú Quốc 3N2Đ đã full chỗ, ngừng nhận khách nhé cả nhà!";
assert.strictEqual(isClosedMessage(closeMsg, cfg), true);
const afterClose = removeClosedToursByMessage(activeTours, closeMsg);
assert.strictEqual(afterClose.length, 0);

// 5. Test cấp Mã Tour cố định (RR-001...) + xuất CSV + không còn tạo tour-tracking.doc
const tmpDir = path.join(__dirname, ".test-reports");
fs.mkdirSync(tmpDir, { recursive: true });
const [codedTour] = assignTourCodes([parsed], tmpDir);
assert.strictEqual(codedTour.tourCode, "RR-001", "Tour đầu tiên phải được cấp mã RR-001");
const reportPromise = updateRealTimeReports(
  [codedTour],
  [{ ...expiredTour, reason: "Đã tự động xóa (Qua ngày khởi hành)" }],
  tmpDir,
  { disableSheetSync: true }
).then((reportRes) => {
  const csvContent = fs.readFileSync(path.join(tmpDir, "tour-tracking.csv"), "utf8");
  assert(csvContent.includes("RR-001"), "File CSV phải có Mã Tour RR-001");
  assert(csvContent.includes("Hội Săn Tour Du Lịch"), "File Excel CSV phải có tên nhóm chat");
  assert(csvContent.includes("Nguyễn Lan Anh"), "File Excel CSV phải có tên người đăng");
  assert(csvContent.includes("22:15"), "File Excel CSV phải có giờ đăng");
  assert.strictEqual(
    fs.existsSync(path.join(tmpDir, "tour-tracking.doc")),
    false,
    "Không được tạo lại file tour-tracking.doc cũ (đã chuyển sang Google Trang tính online)"
  );
  assert(reportRes.rows.some((r) => r.tourCode === "RR-001"), "Danh sách đồng bộ Google Sheets phải có Mã Tour RR-001");
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// 6. Test phân loại 3 nhóm: Trong nước, Trung Quốc, Châu Âu + tự động bổ sung ảnh & video + suy luận năm mới
const cnTour = parseTourMessage(
  {
    text: "🎆 CHỈ #6290K SĂN TUYẾT KIỆU TỬ ĐÓN TẾT DƯƠNG – Khởi hành: 29/12, 01/01, 15/02",
    groupName: "VÂN\u00a0NAM\u00a0TOUR",
  },
  cfg,
  now
);
const euTour = parseTourMessage(
  { text: "TOUR CHÂU ÂU PHÁP THỤY SĨ Ý 10N9Đ GIÁ 59.900.000đ khởi hành 15/01/2027", groupName: "ĐỐI TÁC EM KHÁNH" },
  cfg,
  now
);
assert(parsed.category.includes("domestic"), "Phú Quốc phải thuộc Tour Trong Nước");
assert(cnTour.category.includes("china"), "Kiệu Tử Sơn phải thuộc Tour Trung Quốc");
assert.strictEqual(cnTour.location, "Kiệu Tử Sơn", "Phải nhận diện đúng địa danh chi tiết Kiệu Tử Sơn");
assert.strictEqual(cnTour.price, "6.290.000đ", "Giá #6290K phải chuẩn hóa thành 6.290.000đ");
assert(cnTour.expiresAt.startsWith("2027-02-15"), "Lịch 15/02 khi đang ở tháng 12/2026 phải hiểu là 15/02/2027");
assert(euTour.category.includes("europe"), "Pháp Thụy Sĩ Ý phải thuộc Tour Châu Âu");

// 7. Test tự động bóc tách nhiều lựa chọn tour (lộ trình & phương tiện khác nhau trong 1 bài đăng)
const multiPost = `
🔥 CHÍNH THỨC MỞ BÁN TOUR TẾT NGUYÊN ĐÁN VÂN NAM
🚌 TOUR ĐƯỜNG BỘ | ĐÓN TẠI HÀ NỘI
📍 NÚI TUYẾT KIỆU TỬ SƠN – CÔN MINH | 4N4Đ
🗓 Khởi hành: Mùng 2, 3, 4 Tết
💰 Giá trọn gói chỉ #6990K/khách
🚌 Di chuyển bằng ô tô
📍 NÚI TUYẾT KIỆU TỬ SƠN – CÔN MINH | 4N4Đ
🗓 Khởi hành: Mùng 2, 3, 4 Tết
💰 Giá trọn gói chỉ #7690K/khách
🚄 Kết hợp ô tô & 02 chặng tàu cao tốc
📍 ĐẠI LÝ – LỆ GIANG – CÔN MINH | 5N5Đ
🗓 Khởi hành: Mùng 2, 3 Tết
💰 Giá trọn gói chỉ #11590K/khách
`;
const parsedMulti = parseTourMessage({ text: multiPost, groupName: "VÂN NAM TOUR" }, cfg, now);
assert.strictEqual(parsedMulti.hasMultipleOptions, true, "Phải nhận diện bài có nhiều lựa chọn tour");
assert.strictEqual(parsedMulti.options.length, 3, "Phải tách đúng 3 lựa chọn lộ trình/phương tiện");
assert(parsedMulti.options[0].transport.includes("Ô tô"), "Lựa chọn 1 phải là Ô tô");
assert(parsedMulti.options[1].transport.includes("Tàu cao tốc"), "Lựa chọn 2 phải nhận diện Tàu cao tốc");
assert.notStrictEqual(parsedMulti.options[0].name, parsedMulti.options[1].name, "Hai lộ trình trùng tên khác phương tiện phải được gắn nhãn phân biệt");
assert.strictEqual(parsedMulti.price, "6.990.000đ", "Giá đại diện ngoài thẻ phải là mức giá thấp nhất");
assert.strictEqual(parsedMulti.departureDate, "Mùng 2, 3, 4 Tết", "Phải trích xuất được lịch khởi hành Mùng 2, 3, 4 Tết");

// 8. Test nhận diện bài thanh lý vé máy bay & thanh lý phòng khách sạn đưa vào mục Combo Vé & Resort
const flightLiqMsg = `Thanh lý gấp cặp vé máy bay khứ hồi Hà Nội - Phú Quốc 25/12 - 28/12 giá 2.200k/vé, LH 0911222333`;
assert.strictEqual(isTourPost(flightLiqMsg, cfg), true, "Phải nhận diện bài thanh lý vé máy bay ngắn gọn");
const parsedFlightLiq = parseTourMessage({ text: flightLiqMsg, groupName: "TOUR GIỜ CHÓT" }, cfg, now);
assert(parsedFlightLiq.category.includes("combo"), "Thanh lý vé máy bay phải được gán vào mục combo");
assert.strictEqual(parsedFlightLiq.tag, "THANH LÝ VÉ BAY", "Phải gắn tag THANH LÝ VÉ BAY");
assert.strictEqual(parsedFlightLiq.departureDate, "25/12 – 28/12/2026", "Phải trích xuất đúng ngày bay 25/12 – 28/12/2026");

const hotelLiqMsg = `Pass lại 2 phòng khách sạn Vinpearl Phú Quốc ngày 30/12 kèm buffet sáng giá chỉ 1.450k/phòng/đêm`;
assert.strictEqual(isTourPost(hotelLiqMsg, cfg), true, "Phải nhận diện bài thanh lý / pass phòng khách sạn");
const parsedHotelLiq = parseTourMessage({ text: hotelLiqMsg, groupName: "NỘI ĐỊA - CTV" }, cfg, now);
assert(parsedHotelLiq.category.includes("combo"), "Thanh lý khách sạn phải được gán vào mục combo");
assert.strictEqual(parsedHotelLiq.tag, "THANH LÝ PHÒNG", "Phải gắn tag THANH LÝ PHÒNG");
assert.strictEqual(parsedHotelLiq.departureDate, "30/12/2026", "Phải trích xuất đúng ngày nhận phòng 30/12/2026");

assert.strictEqual(
  extractDepartureDateLabel("Tour Ninh Bình 2N1Đ khởi hành hằng ngày", now),
  "Hằng ngày"
);
assert.strictEqual(
  detectFlightHotelDeal("Tour Bắc Kinh 5N4Đ bay Vietnam Airlines, khách sạn 4 sao, cam kết No Shopping").isDeal,
  false,
  "Tour trọn gói thông thường không được nhận nhầm thành thanh lý phòng/vé"
);

// 9. Test tạo nội dung đăng TikTok: đổi SĐT (kể cả dính liền chữ) & luôn kèm "Chi tiết trong bio"
const ttCaption = buildTikTokCaption(
  parsed,
  "TOUR ĐÀ LẠT 3N2Đ GIÁ 2.990K\nLiên hệ 0912345678zalo hoặc 0988.111.222 để giữ chỗ!",
  cfg
);
assert(!ttCaption.includes("0912345678"), "Caption TikTok không được sót SĐT dính liền chữ");
assert(!ttCaption.includes("0988.111.222"), "Caption TikTok không được sót SĐT đối tác");
assert(ttCaption.includes("0936 806 488"), "Caption TikTok phải có SĐT mới 0936 806 488");
assert(/chi tiết trong bio/i.test(ttCaption), 'Caption TikTok phải đính kèm chữ "Chi tiết trong bio"');

// 10. Test ghép ảnh có sẵn trong nhóm Zalo (album gộp, ảnh gửi rời nhiều tấm, tin nhắn tách đôi, ảnh lazy-load)
const sampleChat = [
  { domIdx: 0, msgId: "bb_msg_id_1798011415106", msgTimestampMs: 1798011415106, sender: "Mai Lan", hasExplicitSender: true, text: "TOUR NHẬT BẢN MÙA ĐÔNG 5N4Đ BAY VIETNAM AIRLINES GIÁ 35.900.000đ KHỞI HÀNH 06/01", photoUrls: [] },
  { domIdx: 1, msgId: "bb_msg_id_1798011416162", msgTimestampMs: 1798011416162, sender: "Mai Lan", hasExplicitSender: false, text: "🏡 SHIRAKAWAGO: Ngôi làng cổ tích nổi tiếng với những mái nhà tranh độc đáo!", photoUrls: [] },
  { domIdx: 2, msgId: "bb_msg_id_1798011416486", msgTimestampMs: 1798011416486, sender: "Mai Lan", hasExplicitSender: false, text: "", photoUrls: ["blob:https://chat.zalo.me/img1", "blob:https://chat.zalo.me/img2"], hasPhotoContainer: true },
  // 4 ảnh gửi rời trước bài text (kể cả lặp lại tên người gửi & 1 tấm lazy-load chưa kịp hiện img)
  { domIdx: 3, msgId: "bb_msg_id_1798012001000", msgTimestampMs: 1798012001000, sender: "Thơ", hasExplicitSender: true, text: "", photoUrls: ["blob:https://chat.zalo.me/single1"], hasPhotoContainer: true },
  { domIdx: 4, msgId: "bb_msg_id_1798012002000", msgTimestampMs: 1798012002000, sender: "Thơ", hasExplicitSender: true, text: "", photoUrls: [], hasPhotoContainer: true },
  { domIdx: 5, msgId: "bb_msg_id_1798012003000", msgTimestampMs: 1798012003000, sender: "Thơ", hasExplicitSender: true, text: "", photoUrls: ["blob:https://chat.zalo.me/single3"], hasPhotoContainer: true },
  { domIdx: 6, msgId: "bb_msg_id_1798012004000", msgTimestampMs: 1798012004000, sender: "Thơ", hasExplicitSender: false, text: "TOUR HẠ LONG DU THUYỀN 5 SAO TRỌN GÓI 2N1Đ GIÁ 1.990.000đ KHỞI HÀNH 28/12", photoUrls: [] },
];
const paired = attachAdjacentGroupPhotos(sampleChat, cfg);
assert(paired[0].text.includes("SHIRAKAWAGO"), "Phải tự động gộp phần văn bản bị Zalo cắt đôi vào bài tour chính");
assert.deepStrictEqual(paired[0].attachedPhotoDomIdxs, [2], "Bài text bị cắt đôi vẫn phải ghép được ảnh gửi ngay sau đoạn tiếp theo");
assert.deepStrictEqual(paired[0].attachedPhotoMsgIds, ["bb_msg_id_1798011416486"], "Phải lưu msgId cố định của ảnh đính kèm");
const haLongMsg = paired.find((m) => m.text.includes("HẠ LONG"));
assert.deepStrictEqual(
  haLongMsg.attachedPhotoDomIdxs,
  [3, 4, 5],
  "Phải gom đủ cả 3 ảnh gửi rời (kể cả khi lặp tên người gửi & ảnh lazy-load chưa kịp hiện img)"
);

// 10b. Test nhận diện địa danh viết hoa không dấu (WYNDHAM VEDANA NINH BINH -> Ninh Bình)
const nbHotel = parseTourMessage(
  {
    text: "WYNDHAM VEDANA NINH BINH\nEm sẵn quỹ tết dương lịch 1,2/1/2027 giá phòng Deluxe 2400k/p/đêm",
    groupName: "TOUR GIỜ CHÓT",
  },
  cfg,
  now
);
assert.strictEqual(nbHotel.location, "Ninh Bình", "Phải nhận diện đúng Ninh Bình dù bài viết không dấu");

// 10c. Test bộ kiểm tra ảnh AI hợp lệ (từ chối JSON lỗi, chấp nhận JPEG/PNG thật)
assert.strictEqual(isValidImageBuffer(Buffer.from('{"status":402,"error":"FREE_LIMIT"}')), false, "Không được nhận JSON lỗi là file ảnh");
const fakeJpeg = Buffer.alloc(12000, 0);
fakeJpeg[0] = 0xff;
fakeJpeg[1] = 0xd8;
fakeJpeg[2] = 0xff;
assert.strictEqual(isValidImageBuffer(fakeJpeg), "jpg", "Phải nhận diện đúng magic bytes JPEG hợp lệ");

// 11. Test trạng thái chống đăng trùng TikTok & seed mốc tour cũ
const tmpTtDir = path.join(__dirname, ".test-tiktok-state");
fs.rmSync(tmpTtDir, { recursive: true, force: true });
fs.mkdirSync(tmpTtDir, { recursive: true });
const seeded = seedExistingToursIfNeeded([parsed], tmpTtDir);
assert.strictEqual(isAlreadyPostedToTikTok(parsed, seeded), true, "Tour cũ trong mốc ban đầu không được đăng lại");
assert.strictEqual(isAlreadyPostedToTikTok(cnTour, seeded), false, "Tour mới quét phải được phép đăng TikTok");
markPostedToTikTok(cnTour, seeded, tmpTtDir, { imageCount: 3, imageSource: "group" });
const reloaded = loadPostedState(tmpTtDir);
assert.strictEqual(isAlreadyPostedToTikTok(cnTour, reloaded), true, "Tour đã đăng TikTok phải được lưu chống trùng");
fs.rmSync(tmpTtDir, { recursive: true, force: true });

Promise.all([
  reportPromise,
  enrichTourMedia(euTour, false),
  enrichTourMedia({ ...euTour, image: "assets/covers/tour-custom-ai.jpg" }, false),
]).then(([, enriched, enrichedAi]) => {
  assert(Array.isArray(enriched.gallery) && enriched.gallery.length >= 2, "Phải tự động có bộ sưu tập ảnh");
  assert(enriched.videoUrl && enriched.videoUrl.includes("youtube.com/embed"), "Phải tự động có video review");
  assert.strictEqual(
    enrichedAi.image,
    "assets/covers/tour-custom-ai.jpg",
    "enrichTourMedia phải giữ nguyên ảnh bìa AI cục bộ (assets/covers/...) ở vị trí đầu tiên"
  );
  console.log("✅ Tất cả test đổi SĐT/Zalo, Mã Tour RR-001, Google Sheets/CSV, phân loại, ghép ảnh rời Zalo, ảnh bìa AI & TikTok Auto-Post đều PASS!");
});
