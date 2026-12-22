/**
 * Tự động bổ sung thư viện ảnh độ phân giải cao & video du lịch cho từng điểm đến
 * (kết hợp kho ảnh/video tuyển chọn + tìm ảnh trực tiếp từ Wikimedia Commons khi cần).
 */

const MEDIA_LIBRARY = {
  "Phú Quốc": {
    images: [
      "https://images.unsplash.com/photo-1589394815804-964ed0be2eb5?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1519046904884-53103b34b206?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  },
  "Sapa": {
    images: [
      "https://images.unsplash.com/photo-1570366583862-f91883984fde?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1555921015-5532091f6026?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/5qap5aO4i9A",
  },
  "Đà Nẵng": {
    images: [
      "https://images.unsplash.com/photo-1559592413-7cec4d0cae2b?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1583417319070-4a69db38a482?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  },
  "Hạ Long": {
    images: [
      "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1573270689103-d7a4e42b609a?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  },
  "Nha Trang": {
    images: [
      "https://images.unsplash.com/photo-1537956965359-7573183d1f57?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  },
  "Đà Lạt": {
    images: [
      "https://images.unsplash.com/photo-1558005530-a7958896ec60?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/5qap5aO4i9A",
  },
  "Hà Giang": {
    images: [
      "https://images.unsplash.com/photo-1555921015-5532091f6026?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1570366583862-f91883984fde?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/5qap5aO4i9A",
  },
  "Ninh Bình": {
    images: [
      "https://images.unsplash.com/photo-1583417319070-4a69db38a482?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  },
  "Vân Nam": {
    images: [
      "https://images.unsplash.com/photo-1547981609-4b6bfe67ca0b?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1508804185872-d7badad00f7d?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1513415277900-a62401e19be4?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/7PIji8OubXU",
  },
  "Trung Quốc": {
    images: [
      "https://images.unsplash.com/photo-1508804185872-d7badad00f7d?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1547981609-4b6bfe67ca0b?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1537531383496-f4749b8032cf?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/7PIji8OubXU",
  },
  "Châu Âu": {
    images: [
      "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=900&q=80",
      "https://images.unsplash.com/photo-1523906834658-6e24ef2386f9?auto=format&fit=crop&w=900&q=80",
    ],
    videoUrl: "https://www.youtube.com/embed/3SsK-cxlj_w",
  },
};

function getPresetMedia(location, category = []) {
  if (MEDIA_LIBRARY[location]) return MEDIA_LIBRARY[location];
  if (category.includes("china")) return MEDIA_LIBRARY["Trung Quốc"];
  if (category.includes("europe")) return MEDIA_LIBRARY["Châu Âu"];
  return MEDIA_LIBRARY["Phú Quốc"];
}

/**
 * Tìm thêm ảnh thực tế trên web (Wikimedia Commons API miễn phí, không cần API key).
 */
async function searchWebImages(query, limit = 3) {
  try {
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query + " tourism landscape"
      )}&gsrnamespace=6&gsrlimit=${limit}&prop=imageinfo&iiprop=url&iiurlwidth=900&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    return pages
      .map((p) => p?.imageinfo?.[0]?.thumburl || p?.imageinfo?.[0]?.url)
      .filter((u) => u && /\.(jpe?g|png|webp)$/i.test(u));
  } catch {
    return [];
  }
}

/**
 * Bổ sung bộ sưu tập ảnh (gallery) và video cho đối tượng tour.
 */
async function enrichTourMedia(tour, enableWebSearch = true) {
  const preset = getPresetMedia(tour.location, tour.category);
  const gallery = [];

  if (tour.image && !gallery.includes(tour.image)) {
    gallery.push(tour.image);
  }

  for (const img of preset.images) {
    if (!gallery.includes(img)) gallery.push(img);
  }

  if (enableWebSearch && tour.location && tour.location !== "Việt Nam") {
    const webImgs = await searchWebImages(tour.location, 2);
    for (const img of webImgs) {
      if (!gallery.includes(img)) gallery.push(img);
    }
  }

  return {
    ...tour,
    image: gallery[0] || preset.images[0],
    gallery: gallery.slice(0, 5),
    videoUrl: tour.videoUrl || preset.videoUrl || "",
  };
}

module.exports = {
  MEDIA_LIBRARY,
  getPresetMedia,
  searchWebImages,
  enrichTourMedia,
};
