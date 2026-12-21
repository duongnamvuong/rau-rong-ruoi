// ==========================================================
// CẤU HÌNH TRANG BIO DU LỊCH (Chỉnh sửa nhanh tại đây)
// ==========================================================
const BIO_CONFIG = {
  brand: {
    name: "Rose Rong Ruổi",
    handle: "@roserongruoi",
    verified: true,
    tagline: "Combo Du Lịch Giá Tốt • Vé Máy Bay • Resort 4-5★",
    location: "TP. Hồ Chí Minh & Toàn Quốc",
    avatar: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=300&q=80",
    cover: "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=900&q=80",
    hotline: "0936 806 488",
    zaloUrl: "https://zalo.me/0936806488",
    messengerUrl: "https://m.me/wanderviet",
  },

  stats: [
    { value: "15K+", label: "Khách đã đi" },
    { value: "4.9★", label: "Đánh giá" },
    { value: "60+", label: "Điểm đến" },
  ],

  socials: [
    { name: "TikTok", icon: "tiktok", url: "https://tiktok.com" },
    { name: "Facebook", icon: "facebook", url: "https://facebook.com" },
    { name: "Instagram", icon: "instagram", url: "https://instagram.com" },
    { name: "YouTube", icon: "youtube", url: "https://youtube.com" },
    { name: "Zalo", icon: "zalo", url: "https://zalo.me/0936806488" },
  ],

  promo: {
    badge: "FLASH SALE",
    title: "Giảm ngay 500K cho nhóm từ 2 khách",
    subtitle: "Áp dụng cho Combo Phú Quốc, Đà Nẵng & Thái Lan",
    voucherCode: "DULICH500K",
  },

  quickLinks: [
    {
      title: "Săn Combo Vé Máy Bay + Resort 5★",
      subtitle: "Ưu đãi độc quyền tiết kiệm đến 35%",
      badge: "HOT",
      icon: "✈️",
      url: "#tours",
      action: "scroll",
    },
    {
      title: "Nhận Báo Giá Tour Đoàn / Teambuilding",
      subtitle: "Thiết kế lịch trình riêng cho công ty & gia đình",
      badge: "MIỄN PHÍ",
      icon: "📋",
      action: "consult",
    },
  ],

  categories: [
    { id: "all", label: "Tất cả" },
    { id: "domestic", label: "Tour Trong Nước" },
    { id: "china", label: "Tour Trung Quốc" },
    { id: "europe", label: "Tour Châu Âu" },
    { id: "international", label: "Quốc Tế Khác" },
  ],

  tours: [
    {
      id: "phu-quoc-3n2d",
      title: "Combo Phú Quốc 3N2Đ – Resort 5★ Biển Riêng",
      location: "Phú Quốc",
      duration: "3 Ngày 2 Đêm",
      category: ["domestic"],
      tag: "-30%",
      rating: "4.9",
      oldPrice: "5.200.000đ",
      price: "3.690.000đ",
      image: "https://images.unsplash.com/photo-1589394815804-964ed0be2eb5?auto=format&fit=crop&w=900&q=80",
      gallery: [
        "https://images.unsplash.com/photo-1589394815804-964ed0be2eb5?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1519046904884-53103b34b206?auto=format&fit=crop&w=900&q=80",
      ],
      videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
      highlights: [
        "Vé máy bay khứ hồi kèm 7kg hành lý xách tay",
        "02 đêm nghỉ dưỡng Resort 5★ sát biển + Buffet sáng",
        "Xe đưa đón sân bay 2 chiều miễn phí",
        "Tặng vé vui chơi Grand World & chụp ảnh hoàng hôn",
      ],
      description:
        "Trải nghiệm kỳ nghỉ sang chảnh tại đảo ngọc với bãi biển riêng, hồ bơi vô cực và lịch trình tự do linh hoạt.",
    },
    {
      id: "van-nam-le-giang-6n5d",
      title: "Tour Trung Quốc 6N5Đ – Côn Minh • Đại Lý • Lệ Giang • Shangrila",
      location: "Vân Nam",
      duration: "6 Ngày 5 Đêm",
      category: ["china"],
      tag: "HOT VÂN NAM",
      rating: "4.9",
      oldPrice: "15.990.000đ",
      price: "13.490.000đ",
      image: "https://images.unsplash.com/photo-1547981609-4b6bfe67ca0b?auto=format&fit=crop&w=900&q=80",
      gallery: [
        "https://images.unsplash.com/photo-1547981609-4b6bfe67ca0b?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1508804185872-d7badad00f7d?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1513415277900-a62401e19be4?auto=format&fit=crop&w=900&q=80",
      ],
      videoUrl: "https://www.youtube.com/embed/7PIji8OubXU",
      highlights: [
        "Khách sạn 4-5★ tiêu chuẩn địa phương suốt tuyến",
        "Check-in Thành cổ Lệ Giang, Núi Tuyết Ngọc Long & Lam Nguyệt Cốc",
        "Trải nghiệm tàu cao tốc hiện đại + ẩm thực đặc sản Vân Nam",
        "Bao gồm Visa đoàn, bảo hiểm du lịch & HDV tiếng Việt",
      ],
      description:
        "Hành trình khám phá cung đường đẹp nhất Vân Nam – Trung Quốc với cổ trấn nghìn năm và núi tuyết hùng vĩ.",
    },
    {
      id: "chau-au-phap-thuy-si-y",
      title: "Tour Châu Âu 10N9Đ – Pháp • Thụy Sĩ • Ý (Mùa Đẹp Nhất)",
      location: "Châu Âu",
      duration: "10 Ngày 9 Đêm",
      category: ["europe"],
      tag: "GIỜ CHÓT",
      rating: "5.0",
      oldPrice: "68.900.000đ",
      price: "59.900.000đ",
      image: "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=900&q=80",
      gallery: [
        "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1523906834658-6e24ef2386f9?auto=format&fit=crop&w=900&q=80",
      ],
      videoUrl: "https://www.youtube.com/embed/3SsK-cxlj_w",
      highlights: [
        "Bay hãng hàng không 5★, khách sạn 4★ trung tâm Châu Âu",
        "Tham quan Tháp Eiffel, Du thuyền sông Seine, Làng cổ Thụy Sĩ & Venice",
        "Hỗ trợ trọn gói hồ sơ Visa Schengen tỷ lệ đậu cao",
        "HDV chuyên tuyến Châu Âu đi suốt hành trình từ Việt Nam",
      ],
      description:
        "Chạm tay vào giấc mơ Châu Âu qua 3 quốc gia lãng mạn nhất: Paris hoa lệ, dãy Alps Thụy Sĩ và thành phố kênh đào Venice.",
    },
    {
      id: "sapa-san-may",
      title: "Tour Sapa 2N1Đ – Săn Mây Đỉnh Fansipan",
      location: "Sapa",
      duration: "2 Ngày 1 Đêm",
      category: ["domestic"],
      tag: "BÁN CHẠY",
      rating: "4.8",
      oldPrice: "2.890.000đ",
      price: "2.190.000đ",
      image: "https://images.unsplash.com/photo-1570366583862-f91883984fde?auto=format&fit=crop&w=900&q=80",
      gallery: [
        "https://images.unsplash.com/photo-1570366583862-f91883984fde?auto=format&fit=crop&w=900&q=80",
        "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=900&q=80",
      ],
      videoUrl: "https://www.youtube.com/embed/5qap5aO4i9A",
      highlights: [
        "Xe Cabin VIP khứ hồi Hà Nội – Sapa",
        "Khách sạn 4★ trung tâm view núi Hoàng Liên Sơn",
        "Check-in Bản Cát Cát, Moana & Cáp treo Fansipan",
        "Bao gồm 3 bữa đặc sản Tây Bắc (lẩu cá hồi, thắng cố)",
      ],
      description:
        "Hành trình thư giãn giữa biển mây Sapa, phù hợp cho cặp đôi và nhóm bạn đi cuối tuần.",
    },
  ],
};
