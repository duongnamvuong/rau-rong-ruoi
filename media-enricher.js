/**
 * Bộ quản lý & tái sử dụng hình ảnh/video điểm đến thực tế từ 1 file dùng chung duy nhất: media-catalog.json
 * - Đọc toàn bộ ảnh danh thắng thực tế từ media-catalog.json
 * - Nếu gặp điểm đến mới chưa có trong file, tự động tìm trên Wikimedia/Wikipedia (kèm User-Agent chuẩn)
 *   và LƯU NGƯỢC VÀO media-catalog.json để tái sử dụng lâu dài.
 */

const fs = require("fs");
const path = require("path");

const CATALOG_PATH = path.join(__dirname, "media-catalog.json");
const UA =
  "RoseRongRuoiTravelBot/1.0 (https://duongnamvuong.github.io/rau-rong-ruoi/; contact@roserongruoi.vn)";

const FALLBACK_VIDEOS = {
  china: "https://www.youtube.com/embed/7PIji8OubXU",
  europe: "https://www.youtube.com/embed/3SsK-cxlj_w",
  international: "https://www.youtube.com/embed/3SsK-cxlj_w",
  domestic: "https://www.youtube.com/embed/6v2L2UGZJAM",
};

function loadCatalog() {
  try {
    if (fs.existsSync(CATALOG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
      if (parsed && parsed.destinations) return parsed;
    }
  } catch {
    // ignore corrupt read
  }
  return {
    _meta: {
      description: "Kho ảnh & video điểm đến du lịch thực tế dùng chung",
      updatedAt: new Date().toISOString(),
    },
    destinations: {},
  };
}

function saveCatalog(catalog) {
  catalog._meta = {
    ...(catalog._meta || {}),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2), "utf8");
}

function getPresetMedia(location, category = []) {
  const catalog = loadCatalog();
  const dests = catalog.destinations || {};

  if (dests[location] && Array.isArray(dests[location].images) && dests[location].images.length > 0) {
    return dests[location];
  }
  if (category.includes("china") && dests["Trung Quốc"]) return dests["Trung Quốc"];
  if (category.includes("europe") && dests["Châu Âu"]) return dests["Châu Âu"];
  if (category.includes("international") && dests["Nhật Bản"]) return dests["Nhật Bản"];
  if (dests["Hạ Long"]) return dests["Hạ Long"];

  return {
    images: [
      "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1d/Halong_Bay_in_2019.jpg/960px-Halong_Bay_in_2019.jpg",
    ],
    videoUrl: FALLBACK_VIDEOS[category[0]] || FALLBACK_VIDEOS.domestic,
  };
}

/**
 * Tìm ảnh thực tế trên Wikimedia Commons (có User-Agent hợp lệ).
 */
async function searchWebImages(query, limit = 4) {
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query + " landmark landscape"
    )}&gsrnamespace=6&gsrlimit=${limit + 3}&prop=imageinfo&iiprop=url|mime&iiurlwidth=960&format=json`;
    const res = await fetch(url, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    const urls = [];
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info || !/^image\/(jpeg|png|webp)$/i.test(info.mime || "")) continue;
      const u = info.thumburl || info.url;
      if (u && !urls.includes(u)) urls.push(u);
      if (urls.length >= limit) break;
    }
    return urls;
  } catch {
    return [];
  }
}

function hashOffset(idStr, len) {
  if (!len || len <= 1) return 0;
  let sum = 0;
  for (const ch of String(idStr || "")) sum += ch.charCodeAt(0);
  return sum % len;
}

/**
 * Bổ sung bộ sưu tập ảnh thực tế (gallery) và video cho tour từ media-catalog.json.
 * Nếu điểm đến chưa có trong media-catalog.json, tự tìm trên web và lưu lại vào file để tái sử dụng.
 */
async function enrichTourMedia(tour, enableWebSearch = true) {
  const catalog = loadCatalog();
  const dests = catalog.destinations || {};
  const loc = tour.location || "Hạ Long";
  const cat = (tour.category && tour.category[0]) || "domestic";

  let entry = dests[loc];

  // Nếu điểm đến mới chưa có sẵn trong media-catalog.json -> tự tìm và lưu vào file dùng chung
  if ((!entry || !Array.isArray(entry.images) || entry.images.length === 0) && enableWebSearch) {
    const found = await searchWebImages(loc, 4);
    if (found.length > 0) {
      entry = {
        category: cat,
        images: found,
        videoUrl: FALLBACK_VIDEOS[cat] || FALLBACK_VIDEOS.domestic,
      };
      catalog.destinations[loc] = entry;
      saveCatalog(catalog);
    }
  }

  if (!entry || !Array.isArray(entry.images) || entry.images.length === 0) {
    entry = getPresetMedia(loc, tour.category);
  }

  // Xoay vòng thứ tự ảnh bìa theo hash ID tour để các bài cùng tuyến (VD: nhiều bài Vân Nam) không bị trùng y hệt 1 ảnh bìa
  const baseImgs = [...(entry.images || [])];
  const offset = hashOffset(tour.id || tour.title, baseImgs.length);
  const rotated =
    offset > 0 ? [...baseImgs.slice(offset), ...baseImgs.slice(0, offset)] : baseImgs;

  const gallery = [];
  // Ưu tiên ảnh bìa AI riêng của tour (assets/covers/...) hoặc ảnh thật từ Zalo (không phải ảnh mặc định cũ của Unsplash)
  if (
    tour.image &&
    (tour.image.startsWith("assets/covers/") ||
      (tour.image.startsWith("https://") && !tour.image.includes("images.unsplash.com")))
  ) {
    gallery.push(tour.image);
  }

  for (const img of rotated) {
    if (!gallery.includes(img)) gallery.push(img);
  }

  // Bổ sung ảnh điểm đến thực tế riêng cho từng Lựa chọn lộ trình con (options) từ media-catalog.json
  let enrichedOptions = tour.options;
  if (Array.isArray(tour.options) && tour.options.length > 0) {
    enrichedOptions = tour.options.map((opt, idx) => {
      const optEntry = getPresetMedia(opt.location || loc, opt.category || tour.category);
      const optImgs = optEntry.images || [];
      const optImg = optImgs.length > 0 ? optImgs[idx % optImgs.length] : gallery[0] || "";
      if (optImg && !gallery.includes(optImg) && gallery.length < 8) {
        gallery.push(optImg);
      }
      return {
        ...opt,
        image: optImg,
      };
    });
  }

  return {
    ...tour,
    image: gallery[0] || rotated[0] || "",
    gallery: gallery.slice(0, 8),
    options: enrichedOptions,
    videoUrl: tour.videoUrl || entry.videoUrl || FALLBACK_VIDEOS[cat],
  };
}

module.exports = {
  CATALOG_PATH,
  loadCatalog,
  saveCatalog,
  getPresetMedia,
  searchWebImages,
  enrichTourMedia,
};
