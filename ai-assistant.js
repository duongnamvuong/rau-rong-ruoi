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

const DEFAULT_COVER_PROMPT_TEMPLATE =
  "Ultra-realistic cinematic wide 16:9 travel magazine cover photograph showcasing {destination} — {scene}. Golden hour sunlight, vibrant natural colors, crisp architectural and landscape details, inviting luxury travel atmosphere, shot on 24mm full-frame lens, National Geographic editorial style. Strictly NO text, NO letters, NO numbers, NO logo, NO watermark, NO collage, NO split frame.";

let lastPollinationsCallAt = 0;

function loadEnvVar(names) {
  for (const name of names) {
    if (process.env[name]) return process.env[name].trim();
  }
  if (fs.existsSync(ENV_PATH)) {
    const content = fs.readFileSync(ENV_PATH, "utf8");
    for (const name of names) {
      const re = new RegExp(`^${name}\\s*=\\s*(.+)$`, "m");
      const m = content.match(re);
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

function loadApiKey() {
  return loadEnvVar(["AI_API_KEY", "GEMINI_API_KEY"]);
}

function loadPollinationsKey() {
  return loadEnvVar(["POLLINATIONS_API_KEY"]);
}

function isValidImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10240) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  // WEBP: RIFF....WEBP
  if (
    buf.slice(0, 4).toString("ascii") === "RIFF" &&
    buf.slice(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return false;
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
 * Sinh prompt tạo ảnh bìa du lịch 16:9 bám sát từng tour cụ thể (dựa trên prompt mẫu cấu hình sẵn + Gemini Text API).
 */
async function buildTourCoverPrompt(tour, cfg = {}) {
  const aiCoverCfg = cfg.aiCover || {};
  const template = String(aiCoverCfg.promptTemplate || DEFAULT_COVER_PROMPT_TEMPLATE).trim();
  const destination = tour?.location || "Việt Nam";
  const title = tour?.title || destination;
  const desc = (tour?.description || "").slice(0, 260);
  const highlights = Array.isArray(tour?.highlights) ? tour.highlights.slice(0, 4).join("; ") : "";

  let scene = `iconic scenic landmark of ${destination}, seasonal travel atmosphere`;

  if (loadApiKey()) {
    try {
      const promptReq = `You are a travel photography art director for "Rose Rong Ruổi".
Read this Vietnamese tour summary and return ONLY 1 short English visual scene description (18-32 words, plain text, no quotes, no markdown, no text-in-image instructions) describing the single most iconic, breathtaking real-world landmark, season (winter snow, cherry blossoms, beach resort, ancient town, etc.), and lighting that best represents this specific trip:
- Title: ${title}
- Destination: ${destination}
- Description: ${desc}
- Highlights: ${highlights}`;
      const { text } = await askGemini(promptReq, { temperature: 0.35 });
      const cleaned = String(text || "")
        .replace(/^["'`]+|["'`]+$/g, "")
        .replace(/\r?\n+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned.length >= 15) {
        scene = cleaned.slice(0, 220);
      }
    } catch {
      // keep default scene fallback
    }
  }

  const finalPrompt = template
    .replace(/\{destination\}/gi, destination)
    .replace(/\{title\}/gi, title)
    .replace(/\{scene\}/gi, scene)
    .replace(/\s+/g, " ")
    .trim();

  return finalPrompt.slice(0, 420);
}

/**
 * Dự phòng tạo ảnh AI trực tiếp qua Pollinations Flux (16:9, không logo) khi khóa Gemini ở gói Free Tier (HTTP 429).
 */
async function generateImageViaPollinations(prompt, { width = 1280, height = 720 } = {}) {
  const polKey = loadPollinationsKey();
  const seed = Math.floor(Math.random() * 2000000000) + 1;

  // Khi dùng miễn phí không có key: Pollinations giới hạn 1 ảnh / 45 giây -> tự động giãn nhịp nếu gọi liên tiếp
  if (!polKey && lastPollinationsCallAt > 0) {
    const elapsed = Date.now() - lastPollinationsCallAt;
    const waitMs = 46000 - elapsed;
    if (waitMs > 0 && waitMs <= 46000) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  const baseUrl = polKey
    ? `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&model=flux&seed=${seed}`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&model=flux&seed=${seed}`;

  const headers = { "User-Agent": UA };
  if (polKey) headers.Authorization = `Bearer ${polKey}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    lastPollinationsCallAt = Date.now();
    try {
      const res = await fetch(baseUrl, { headers, signal: AbortSignal.timeout(45000) });
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = res.ok ? isValidImageBuffer(buf) : false;
      if (ext) {
        return { ok: true, buffer: buf, ext, source: polKey ? "pollinations-pro" : "pollinations-flux" };
      }
      // Nếu dính FREE_LIMIT yêu cầu đợi thêm vài giây -> đợi đúng số giây rồi thử lại 1 lần
      if (res.status === 402 || res.status === 429) {
        const errTxt = buf.toString("utf8");
        const retryMatch = errTxt.match(/Retry after\s+(\d+)\s*s/i);
        const retrySec = retryMatch ? Math.min(Number(retryMatch[1]) + 2, 50) : 0;
        if (attempt === 0 && retrySec > 0) {
          await new Promise((r) => setTimeout(r, retrySec * 1000));
          continue;
        }
      }
      break;
    } catch {
      break;
    }
  }
  return { ok: false };
}

/**
 * 3. TẠO ẢNH BÌA BẰNG AI (Google Gemini Image / Nano Banana API -> dự phòng Pollinations Flux AI -> lưu vào assets/covers/ & media-catalog.json)
 */
async function generateAICover({
  destination,
  customPrompt = "",
  targetSlug = "",
  width = 1280,
  height = 720,
  useGeminiImageFirst = true,
  fallbackPollinations = true,
} = {}) {
  const apiKey = loadApiKey();
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const slug = targetSlug || `ai-${slugify(destination)}`;

  // Bước 1: Nhờ Gemini Text tạo prompt nhiếp ảnh du lịch điện ảnh sát thực tế địa danh nhất
  let finalPrompt = customPrompt;
  let lookupInfo = null;
  if (!finalPrompt) {
    if (apiKey) {
      lookupInfo = await lookupDestination(destination).catch(() => null);
    }
    finalPrompt =
      lookupInfo?.aiCoverPrompt ||
      DEFAULT_COVER_PROMPT_TEMPLATE.replace(/\{destination\}/gi, destination || "Vietnam").replace(
        /\{scene\}/gi,
        `iconic scenic landmark of ${destination || "Vietnam"} at golden hour`
      );
  }

  // Bước 2: Thử gọi trực tiếp các model tạo ảnh AI của Google (Gemini Flash Image / Nano Banana)
  let quotaBlocked = false;
  if (apiKey && useGeminiImageFirst) {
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
          const buf = Buffer.from(imgPart.inlineData.data, "base64");
          const validExt = isValidImageBuffer(buf);
          if (!validExt) continue;
          const relPath = `assets/covers/${slug}.${validExt}`;
          const absPath = path.join(ROOT_DIR, relPath);
          fs.writeFileSync(absPath, buf);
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
  }

  // Bước 3: Dự phòng AI Image Generator (Pollinations Flux) dùng chính prompt đã soạn từ Gemini
  if (fallbackPollinations) {
    const pol = await generateImageViaPollinations(finalPrompt, { width, height });
    if (pol.ok && pol.buffer) {
      const relPath = `assets/covers/${slug}.${pol.ext}`;
      fs.writeFileSync(path.join(ROOT_DIR, relPath), pol.buffer);
      registerCoverInCatalog(destination, relPath, lookupInfo);
      return {
        ok: true,
        source: pol.source,
        relativePath: relPath,
        prompt: finalPrompt,
      };
    }
  }

  // Bước 4: Dự phòng cuối cùng nếu cả 2 endpoint tạo ảnh AI đều không sẵn sàng:
  // Dùng kết quả tra cứu AI (lookupInfo) để tải ảnh danh thắng 1280px thật về lưu cục bộ tại assets/covers/
  if (!lookupInfo && apiKey) {
    lookupInfo = await lookupDestination(destination).catch(() => null);
  }
  if (lookupInfo && Array.isArray(lookupInfo.photos) && lookupInfo.photos.length > 0) {
    for (const photoUrl of lookupInfo.photos) {
      try {
        const r = await fetch(photoUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          const validExt = isValidImageBuffer(buf);
          if (!validExt) continue;
          const relPath = `assets/covers/${slug}.${validExt}`;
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
      ? "Khóa API đang ở gói Free Tier (quota model ảnh = 0) và dự phòng tạo ảnh AI tạm bận."
      : "Không tạo được ảnh bìa.",
  };
}

/**
 * Tự động tạo ảnh bìa AI riêng cho từng tour cụ thể dựa trên prompt cấu hình sẵn (tool-config.json -> aiCover)
 * và lưu vào assets/covers/tour-<id>.jpg để gắn làm ảnh bìa trên Web Bio.
 */
async function generateTourAICover(tour, cfg = {}) {
  const aiCoverCfg = cfg.aiCover || {};
  if (aiCoverCfg.enabled === false) {
    return { ok: false, skipped: true, reason: "aiCover disabled" };
  }
  const slug = `tour-${slugify(tour?.id || `${tour?.location || "tour"}-${Date.now()}`)}`;
  // Nếu ảnh bìa AI cho đúng tour này đã tồn tại trên đĩa thì tái sử dụng ngay
  for (const ext of ["jpg", "png", "webp"]) {
    const rel = `assets/covers/${slug}.${ext}`;
    const abs = path.join(ROOT_DIR, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).size >= 10240) {
      return { ok: true, source: "cached-ai-cover", relativePath: rel, prompt: "" };
    }
  }

  const prompt = await buildTourCoverPrompt(tour, cfg);
  return generateAICover({
    destination: tour?.location || "Việt Nam",
    customPrompt: prompt,
    targetSlug: slug,
    width: Number(aiCoverCfg.width) || 1280,
    height: Number(aiCoverCfg.height) || 720,
    useGeminiImageFirst: aiCoverCfg.useGeminiImageFirst !== false,
    fallbackPollinations: aiCoverCfg.fallbackPollinations !== false,
  });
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

  if (cmd === "cover-tour") {
    const { syncToursToWeb } = require("./parser");
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "tool-config.json"), "utf8"));
    const toursPath = path.join(ROOT_DIR, "tours-data.json");
    const tours = JSON.parse(fs.readFileSync(toursPath, "utf8"));
    const limit = Math.max(1, Number(arg) || 3);
    let updated = 0;
    for (let i = 0; i < tours.length && updated < limit; i++) {
      const t = tours[i];
      if (t.image && t.image.startsWith("assets/covers/tour-")) continue;
      console.log(`Đang tạo ảnh bìa AI cho [${t.tourCode || t.id}] "${t.title}"...`);
      const res = await generateTourAICover(t, cfg);
      if (res.ok && res.relativePath) {
        t.image = res.relativePath;
        t.aiCover = true;
        t.gallery = [res.relativePath, ...(t.gallery || []).filter((g) => g !== res.relativePath)].slice(0, 8);
        updated++;
        console.log(`  ✓ Đã tạo ảnh bìa (${res.source}): ${res.relativePath}`);
      } else {
        console.warn(`  ✗ Chưa tạo được ảnh cho "${t.title}": ${res.reason || ""}`);
      }
    }
    if (updated > 0) {
      syncToursToWeb(tours, ROOT_DIR);
      console.log(`Hoàn tất cập nhật ảnh bìa AI cho ${updated} tour vào tours-data.json & tours-data.js!`);
    }
    return;
  }

  console.log("Cách dùng CLI AI của Rose Rong Ruổi:");
  console.log('  node ai-assistant.js lookup "<tên điểm đến>"   -> Tra cứu thông tin & ảnh thực tế bằng AI');
  console.log('  node ai-assistant.js cover "<tên điểm đến>"    -> Tạo ảnh bìa AI lưu vào assets/covers/');
  console.log("  node ai-assistant.js cover-tour [số lượng]     -> Tạo ảnh bìa AI cho các tour mới nhất trên web");
  console.log("  node ai-assistant.js rewrite-all               -> Dùng Gemini AI biên tập lại toàn bộ tên & tóm tắt tour");
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error("[AI Error]", err.message);
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_COVER_PROMPT_TEMPLATE,
  loadApiKey,
  askGemini,
  lookupDestination,
  aiRewriteTour,
  buildTourCoverPrompt,
  isValidImageBuffer,
  generateAICover,
  generateTourAICover,
  registerCoverInCatalog,
};
