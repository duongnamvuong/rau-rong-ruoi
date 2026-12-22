/**
 * AI Assistant cho Bot Du Lịch Rose Rong Ruổi (ai-assistant.js)
 * Tích hợp Gemini API (đọc khóa bảo mật từ file .env, tuyệt đối không lộ khóa lên GitHub):
 *  1. Tiện tra cứu điểm đến, mùa đẹp, lịch trình & tự tìm ảnh/video chuẩn xác (lookupDestination)
 *  2. Đọc hiểu & viết lại tên + tóm tắt tour ngắn gọn, súc tích bằng AI (aiRewriteTour)
 *  3. Tạo ảnh bìa bằng AI (generateAICover) -> lưu vào assets/covers/ & đồng bộ vào media-catalog.json
 */

const fs = require("fs");
const path = require("path");

const ROOT_DIR = __dirname;
const ENV_PATH = path.join(ROOT_DIR, ".env");
const COVERS_DIR = path.join(ROOT_DIR, "assets", "covers");
const CATALOG_PATH = path.join(ROOT_DIR, "media-catalog.json");

const TEXT_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemma-4-31b-it",
  "gemini-2.5-flash-lite",
];

const IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-nano-banana-3",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image",
];

const UA =
  "RoseRongRuoiTravelBot/1.0 (https://duongnamvuong.github.io/rau-rong-ruoi/; contact@roserongruoi.vn)";

function loadApiKey() {
  if (process.env.AI_API_KEY) return process.env.AI_API_KEY.trim();
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  if (fs.existsSync(ENV_PATH)) {
    const content = fs.readFileSync(ENV_PATH, "utf8");
    const m = content.match(/^(?:AI_API_KEY|GEMINI_API_KEY)\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

function slugify(str) {
  return String(str || "cover")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "cover";
}

/**
 * Gọi Gemini Text API với cơ chế tự động chuyển đổi dự phòng qua nhiều model đang hoạt động.
 */
async function askGemini(prompt, { temperature = 0.3 } = {}) {
  const apiKey = loadApiKey();
  if (!apiKey) {
    throw new Error("Chưa có AI_API_KEY trong file .env");
  }

  let lastErr = "";
  for (const model of TEXT_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature },
        }),
        signal: AbortSignal.timeout(20000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        lastErr = `${model} HTTP ${res.status}: ${errBody.slice(0, 120)}`;
        continue;
      }

      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (text) return { text, model };
    } catch (err) {
      lastErr = `${model}: ${err.message}`;
    }
  }

  throw new Error(`Không gọi được Gemini Text API (${lastErr})`);
}

function extractJsonBlock(text) {
  const raw = String(text || "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end > start) {
    return JSON.parse(candidate.slice(start, end + 1));
  }
  throw new Error("Không tìm thấy JSON hợp lệ trong phản hồi AI");
}

/**
 * 1. TIỆN TRA CỨU ĐIỂM ĐẾN & TỰ ĐỘNG TÌM ẢNH/PROMPT BẰNG AI
 */
async function lookupDestination(destinationQuery) {
  const prompt = `Bạn là chuyên gia du lịch của thương hiệu "Rose Rong Ruổi".
Hãy tra cứu và tóm tắt thông tin thực tế về điểm đến/chuyến đi: "${destinationQuery}".
Trả về ĐÚNG 1 JSON (không giải thích thêm) theo cấu trúc:
{
  "locationName": "Tên điểm đến chuẩn ngắn gọn tiếng Việt",
  "category": "domestic | china | europe | international",
  "summary": "Tóm tắt 2 câu súc tích về vẻ đẹp đặc trưng và thời điểm lý tưởng",
  "topSpots": ["Điểm tham quan 1", "Điểm tham quan 2", "Điểm tham quan 3"],
  "wikimediaSearchQuery": "Cụm từ khóa tiếng Anh chính xác nhất của danh thắng nổi tiếng nhất tại đây để tìm ảnh phong cảnh thật (VD: Jiuzhaigou Five Flower Lake)",
  "aiCoverPrompt": "Cinematic wide 16:9 travel photography prompt in English of this exact landmark at golden hour, ultra realistic, National Geographic editorial style, no text, no watermark"
}`;

  const { text, model } = await askGemini(prompt, { temperature: 0.25 });
  const info = extractJsonBlock(text);

  // Tự động tìm luôn ảnh danh thắng thật độ phân giải cao từ Wikimedia theo gợi ý của AI
  let photos = [];
  if (info.wikimediaSearchQuery) {
    try {
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        info.wikimediaSearchQuery
      )}&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=1280&format=json`;
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = await res.json();
        photos = Object.values(data?.query?.pages || {})
          .map((p) => p?.imageinfo?.[0])
          .filter((i) => i && /^image\/(jpeg|png|webp)$/i.test(i.mime || ""))
          .map((i) => (i.thumburl || i.url || "").replace("https://thumb.wikimedia.org/", "https://upload.wikimedia.org/"))
          .filter((u) => u && !/\.svg|logo|map/i.test(u))
          .slice(0, 4);
      }
    } catch {
      // ignore network error
    }
  }

  return { ...info, photos, aiModel: model };
}

/**
 * 2. DÙNG AI ĐỌC LẠI BÀI TOUR ZALO VÀ VIẾT LẠI TÊN + MÔ TẢ NGẮN GỌN, SÚC TÍCH
 */
async function aiRewriteTour(tour) {
  const rawBody = (tour.fullText || tour.description || tour.title || "").slice(0, 2800);
  const optCount = Array.isArray(tour.options) ? tour.options.length : 0;

  const prompt = `Bạn là biên tập viên nội dung du lịch cao cấp cho trang Bio "Rose Rong Ruổi".
Đọc bài đăng tour thô dưới đây và viết lại thật NGẮN GỌN, SÚC TÍCH, DỄ ĐỌC trên điện thoại:
- Tuyệt đối KHÔNG viết hoa toàn bộ cả câu, KHÔNG giữ tên đại lý gốc (như Thiên Thanh, Hanoi Skytours, Vân Nam Tour), KHÔNG dùng câu kéo dài dòng, KHÔNG để icon rối mắt ở đầu tên.
- "title": Tên chuyến đi thật súc tích (tối đa 72 ký tự), thể hiện rõ loại hình (${
    optCount >= 2 ? `Chùm ${optCount} Tour hoặc Tour có ${optCount} lựa chọn` : "Tour / Combo Nghỉ Dưỡng / Vé Máy Bay"
  }), điểm đến chính trong bài và thời lượng (VD: "Tour Thượng Hải – Ô Trấn – Hàng Châu (6N5Đ)", "Chùm 7 Tour Vân Nam Tết Nguyên Đán – Kiệu Tử Sơn • Đại Lý • Lệ Giang").
- "description": Đúng 1–2 câu tóm tắt gãy gọn (tối đa 165 ký tự) nêu rõ đi đâu, phương tiện gì, điểm nhấn đắt giá nhất (No Shopping, KS 4-5★, Tiệc Cung Đình, Cáp treo...).
- "highlights": Mảng 4 gạch đầu dòng ngắn gọn nhất nêu rõ lộ trình, phương tiện, dịch vụ bao gồm và lịch khởi hành.

Bài đăng gốc:
"""
${rawBody}
"""

Trả về ĐÚNG 1 JSON:
{
  "title": "...",
  "description": "...",
  "highlights": ["...", "...", "...", "..."]
}`;

  const { text } = await askGemini(prompt, { temperature: 0.2 });
  const parsed = extractJsonBlock(text);

  return {
    ...tour,
    title: parsed.title ? String(parsed.title).trim().slice(0, 88) : tour.title,
    description: parsed.description ? String(parsed.description).trim().slice(0, 220) : tour.description,
    highlights:
      Array.isArray(parsed.highlights) && parsed.highlights.length >= 2
        ? parsed.highlights.map((h) => String(h).trim()).filter(Boolean).slice(0, 5)
        : tour.highlights,
    aiPolished: true,
  };
}

/**
 * 3. TẠO ẢNH BÌA BẰNG AI (Google Gemini Image / Nano Banana API -> lưu vào assets/covers/ & media-catalog.json)
 */
async function generateAICover({ destination, customPrompt = "", targetSlug = "" } = {}) {
  const apiKey = loadApiKey();
  if (!apiKey) {
    throw new Error("Chưa có AI_API_KEY trong file .env");
  }

  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const slug = targetSlug || `ai-${slugify(destination)}`;

  // Bước 1: Nhờ Gemini Text tạo prompt nhiếp ảnh du lịch điện ảnh sát thực tế địa danh nhất
  let finalPrompt = customPrompt;
  let lookupInfo = null;
  if (!finalPrompt) {
    lookupInfo = await lookupDestination(destination);
    finalPrompt =
      lookupInfo.aiCoverPrompt ||
      `Cinematic wide 16:9 travel cover photography of ${destination}, dramatic golden hour lighting, ultra realistic National Geographic style, no text, no watermark`;
  }

  // Bước 2: Thử gọi trực tiếp các model tạo ảnh AI của Google (Gemini Flash Image / Nano Banana)
  let quotaBlocked = false;
  for (const imgModel of IMAGE_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${imgModel}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: finalPrompt }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
        signal: AbortSignal.timeout(35000),
      });

      if (res.status === 429) {
        quotaBlocked = true;
        continue;
      }
      if (!res.ok) continue;

      const data = await res.json();
      const imgPart = (data?.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
      if (imgPart) {
        const mime = imgPart.inlineData.mimeType || "image/png";
        const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
        const relPath = `assets/covers/${slug}.${ext}`;
        const absPath = path.join(ROOT_DIR, relPath);
        fs.writeFileSync(absPath, Buffer.from(imgPart.inlineData.data, "base64"));
        registerCoverInCatalog(destination, relPath, lookupInfo);
        return {
          ok: true,
          source: imgModel,
          relativePath: relPath,
          prompt: finalPrompt,
        };
      }
    } catch {
      // try next image model
    }
  }

  // Bước 3: Dự phòng thông minh khi khóa API ở gói Free chưa bật Billing cho endpoint Image (HTTP 429):
  // Dùng kết quả tra cứu AI (lookupInfo) để tải ảnh danh thắng 1280px thật về lưu cục bộ tại assets/covers/
  if (!lookupInfo) {
    lookupInfo = await lookupDestination(destination).catch(() => null);
  }
  if (lookupInfo && Array.isArray(lookupInfo.photos) && lookupInfo.photos.length > 0) {
    for (const photoUrl of lookupInfo.photos) {
      try {
        const r = await fetch(photoUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          const relPath = `assets/covers/${slug}.jpg`;
          fs.writeFileSync(path.join(ROOT_DIR, relPath), buf);
          registerCoverInCatalog(destination, relPath, lookupInfo);
          return {
            ok: true,
            source: quotaBlocked
              ? "AI-Curated Landmark Photo (key Free Tier chưa mở quota Gemini Image)"
              : "AI-Curated Landmark Photo",
            relativePath: relPath,
            prompt: finalPrompt,
          };
        }
      } catch {
        // try next photo
      }
    }
  }

  return {
    ok: false,
    quotaBlocked,
    prompt: finalPrompt,
    reason: quotaBlocked
      ? "Khóa API đang ở gói Free Tier (quota model ảnh = 0, cần bật Billing trên Google AI Studio để vẽ ảnh trực tiếp)."
      : "Không tạo được ảnh bìa.",
  };
}

/**
 * Lưu đường dẫn ảnh bìa mới vào đầu danh sách của điểm đến trong media-catalog.json để tái sử dụng lâu dài.
 */
function registerCoverInCatalog(destination, relativeOrUrl, lookupInfo = null) {
  if (!destination) return;
  let catalog = { _meta: {}, destinations: {} };
  if (fs.existsSync(CATALOG_PATH)) {
    try {
      catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    } catch {
      // reset if corrupt
    }
  }
  const existing = catalog.destinations[destination] || {
    category: lookupInfo?.category || "domestic",
    images: [],
    videoUrl: "https://www.youtube.com/embed/6v2L2UGZJAM",
  };
  existing.images = [relativeOrUrl, ...(existing.images || []).filter((x) => x !== relativeOrUrl)].slice(0, 5);
  catalog.destinations[destination] = existing;
  catalog._meta = {
    ...(catalog._meta || {}),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2), "utf8");
}

// ==========================================================
// CLI TIỆN DỤNG:
//   node ai-assistant.js lookup "Cửu Trại Câu"
//   node ai-assistant.js cover "Vân Nam Tuyết Sơn"
//   node ai-assistant.js rewrite-all
// ==========================================================
async function runCli() {
  const [, , cmd, ...rest] = process.argv;
  const arg = rest.join(" ").trim();

  if (cmd === "lookup") {
    const res = await lookupDestination(arg || "Lệ Giang Vân Nam");
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "cover") {
    const res = await generateAICover({ destination: arg || "Vịnh Hạ Long" });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "rewrite-all") {
    const { syncToursToWeb } = require("./parser");
    const { updateRealTimeReports } = require("./report-logger");
    const toursPath = path.join(ROOT_DIR, "tours-data.json");
    const tours = JSON.parse(fs.readFileSync(toursPath, "utf8"));
    console.log(`Đang dùng Gemini AI biên tập lại ${tours.length} tour...`);
    for (let i = 0; i < tours.length; i++) {
      try {
        tours[i] = await aiRewriteTour(tours[i]);
        console.log(`  [${i + 1}/${tours.length}] ✓ ${tours[i].title}`);
      } catch (e) {
        console.warn(`  [${i + 1}/${tours.length}] giữ bản biên tập nhanh (${e.message})`);
      }
    }
    syncToursToWeb(tours, ROOT_DIR);
    await updateRealTimeReports(tours, [], ROOT_DIR);
    console.log("Hoàn tất biên tập AI cho toàn bộ danh sách tour!");
    return;
  }

  console.log("Cách dùng CLI AI của Rose Rong Ruổi:");
  console.log('  node ai-assistant.js lookup "<tên điểm đến>"   -> Tra cứu thông tin & ảnh thực tế bằng AI');
  console.log('  node ai-assistant.js cover "<tên điểm đến>"    -> Tạo ảnh bìa AI lưu vào assets/covers/');
  console.log("  node ai-assistant.js rewrite-all               -> Dùng Gemini AI biên tập lại toàn bộ tên & tóm tắt tour");
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error("[AI Error]", err.message);
    process.exit(1);
  });
}

module.exports = {
  loadApiKey,
  askGemini,
  lookupDestination,
  aiRewriteTour,
  generateAICover,
  registerCoverInCatalog,
};
