(function () {
  const { brand, stats, socials, quickLinks, categories, tours: defaultTours, leadNotification } = BIO_CONFIG;
  let rawTours = Array.isArray(window.AUTO_TOURS) && window.AUTO_TOURS.length > 0
    ? window.AUTO_TOURS
    : defaultTours;

  function getActiveTours(sourceList = rawTours) {
    const now = Date.now();
    return (sourceList || []).filter((t) => {
      if (t.status === "closed" || t.status === "expired") return false;
      if (t.expiresAt) {
        const exp = new Date(t.expiresAt).getTime();
        if (!Number.isNaN(exp) && exp < now) return false;
      }
      return true;
    });
  }

  async function refreshToursLive() {
    if (typeof window.fetch !== "function" || window.location.protocol === "file:") return;
    try {
      const res = await fetch(`tours-data.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const fresh = await res.json();
      if (!Array.isArray(fresh) || fresh.length === 0) return;
      const nextActive = getActiveTours(fresh);
      const prevSig = tours.map((t) => `${t.id}:${t.image || ""}:${t.title || ""}`).join("|");
      const nextSig = nextActive.map((t) => `${t.id}:${t.image || ""}:${t.title || ""}`).join("|");
      if (nextSig !== prevSig) {
        rawTours = fresh;
        tours = nextActive;
        renderTours();
      }
    } catch {
      // keep instant tours-data.js payload if offline
    }
  }

  let tours = getActiveTours();
  let activeCategory = "all";
  let selectedTour = null;
  let selectedOption = null;
  let filteredTours = [];
  let renderedCount = 0;
  let loadMoreObserver = null;
  let pendingVideoUrl = "";
  const PAGE_SIZE = 10;

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  const $ = (id) => document.getElementById(id);

  const SOCIAL_ICONS = {
    tiktok: `<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path fill="#25F4EE" d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48z" transform="translate(-0.7 -0.6)"/><path fill="#FE2C55" d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48z" transform="translate(0.7 0.6)"/><path fill="#FFFFFF" d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48z"/></svg>`,
    facebook: `<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path fill="#FFFFFF" d="M15.12 5.32H17V2.14A26.11 26.11 0 0 0 14.26 2c-2.72 0-4.58 1.66-4.58 4.7v2.62H6.61v3.56h3.07V22h3.68v-9.12h3.06l.46-3.56h-3.52V6.65c0-1.05.29-1.73 1.76-1.73z"/></svg>`,
    youtube: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#FFFFFF" d="M21.58 7.19a2.5 2.5 0 0 0-1.76-1.77C18.25 5 12 5 12 5s-6.25 0-7.82.42A2.5 2.5 0 0 0 2.42 7.2 26.2 26.2 0 0 0 2 12a26.2 26.2 0 0 0 .42 4.81 2.5 2.5 0 0 0 1.76 1.77C5.75 19 12 19 12 19s6.25 0 7.82-.42a2.5 2.5 0 0 0 1.76-1.77A26.2 26.2 0 0 0 22 12a26.2 26.2 0 0 0-.42-4.81zM10 15V9l5.2 3-5.2 3z"/></svg>`,
    zalo: `<svg viewBox="0 0 48 48" width="26" height="26" aria-hidden="true"><path fill="#FFFFFF" d="M24 6C13.5 6 5 13.4 5 22.6c0 5.1 2.6 9.6 6.7 12.6-.3 2.3-1.4 4.4-2.5 5.8-.3.4 0 1 .5.9 2.7-.4 6-1.6 8-2.9 2 .6 4.1.9 6.3.9 10.5 0 19-7.4 19-16.6S34.5 6 24 6z"/><text x="24" y="27.5" text-anchor="middle" fill="#0068FF" font-family="system-ui,-apple-system,sans-serif" font-size="13.5" font-weight="900" letter-spacing="-0.4">Zalo</text></svg>`,
  };

  function showToast(msg) {
    const toast = $("toast");
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function renderProfile() {
    document.title = `${brand.name} — Bio Du Lịch & Ưu Đãi`;
    $("heroCover").style.backgroundImage = `url('${brand.cover}')`;
    $("brandAvatar").src = brand.avatar;
    $("brandName").textContent = brand.name;
    $("verifiedBadge").style.display = brand.verified ? "inline-grid" : "none";
    $("brandHandle").textContent = brand.handle;
    $("brandTagline").textContent = brand.tagline;
    const locEl = $("brandLocation");
    if (locEl) {
      if (brand.location) {
        locEl.textContent = `📍 ${brand.location}`;
      } else {
        locEl.style.display = "none";
      }
    }
    $("footerBrand").textContent = brand.name;
    $("yearNow").textContent = new Date().getFullYear();

    $("stickyZalo").href = brand.zaloUrl;
    $("stickyCall").href = `tel:${brand.hotline.replace(/\s+/g, "")}`;
    const bubble = $("zaloBubble");
    if (bubble) {
      bubble.href = brand.zaloUrl;
      bubble.title = `Chat Zalo: ${brand.hotline}`;
    }

    $("statsRow").innerHTML = stats
      .map(
        (s) => `
      <div class="stat-item">
        <strong>${s.value}</strong>
        <span>${s.label}</span>
      </div>`
      )
      .join("");

    $("socialsRow").innerHTML = socials
      .map(
        (s) => `
      <a class="social-btn social-${escapeHtml(s.icon)}" href="${s.url}" target="_blank" rel="noopener" aria-label="${escapeHtml(s.name)}" title="${escapeHtml(s.name)}">
        ${SOCIAL_ICONS[s.icon] || escapeHtml(s.name.slice(0, 2))}
      </a>`
      )
      .join("");
  }

  function getDepartureLabel(tour) {
    if (tour.departureDate && String(tour.departureDate).trim()) {
      return String(tour.departureDate).trim();
    }
    if (tour.expiresAt) {
      const d = new Date(tour.expiresAt);
      if (!Number.isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}/${mm}/${yyyy}`;
      }
    }
    return "Linh hoạt";
  }

  function renderQuickLinks() {
    $("quickLinks").innerHTML = quickLinks
      .map((item, idx) => {
        const badgeHtml = item.badge ? `<span class="ql-badge">${item.badge}</span>` : "";
        return `
        <button class="quick-link-card" type="button" data-ql-index="${idx}">
          <span class="ql-icon">${item.icon}</span>
          <span class="ql-content">
            <span class="ql-title-row">
              <span class="ql-title">${item.title}</span>
              ${badgeHtml}
            </span>
            <span class="ql-sub">${item.subtitle}</span>
          </span>
          <span class="ql-arrow">›</span>
        </button>`;
      })
      .join("");

    $("quickLinks").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ql-index]");
      if (!btn) return;
      const item = quickLinks[Number(btn.dataset.qlIndex)];
      if (item.action === "consult") {
        openConsultModal(item.title);
      } else if (item.action === "filter") {
        activeCategory = item.category || "combo";
        renderCategories();
        renderTours();
        const target = document.querySelector(item.url || "#tours");
        if (target) target.scrollIntoView({ behavior: "smooth" });
      } else if (item.action === "scroll" && item.url) {
        const target = document.querySelector(item.url);
        if (target) target.scrollIntoView({ behavior: "smooth" });
      } else if (item.url) {
        window.open(item.url, "_blank", "noopener");
      }
    });
  }

  function renderCategories() {
    $("categoryPills").innerHTML = categories
      .map(
        (cat) => `
      <button class="cat-pill ${cat.id === activeCategory ? "active" : ""}" data-cat="${cat.id}" type="button">
        ${cat.label}
      </button>`
      )
      .join("");
  }

  function buildTourCardHtml(tour, idx) {
    const opts = Array.isArray(tour.options) ? tour.options : [];
    const isMulti = opts.length >= 2;
    const transportHtml = tour.transport
      ? `<span class="card-transport-badge">${escapeHtml(tour.transport)}</span>`
      : "";
    const optionsPreviewHtml = isMulti
      ? `<div class="card-options-preview">
           <span class="card-options-label">🔀 Có ${opts.length} lựa chọn lộ trình / phương tiện:</span>
           <div class="card-options-chips">
             ${opts
               .slice(0, 2)
               .map(
                 (o, oIdx) =>
                   `<span class="mini-opt-chip">${oIdx + 1}. ${escapeHtml(o.name.slice(0, 36))}${
                     o.name.length > 36 ? "…" : ""
                   }</span>`
               )
               .join("")}
             ${opts.length > 2 ? `<span class="mini-opt-chip">+${opts.length - 2} gói khác</span>` : ""}
           </div>
         </div>`
      : "";

    const depLabel = getDepartureLabel(tour);
    const imgAttrs =
      idx < 2
        ? `fetchpriority="high" decoding="async"`
        : `loading="lazy" decoding="async"`;

    return `
      <article class="tour-card" data-tour-id="${tour.id}">
        <div class="tour-media">
          <img src="${tour.image}" alt="${escapeHtml(tour.title)}" ${imgAttrs} />
          <span class="tour-tag">${escapeHtml(tour.tag)}</span>
          <span class="tour-rating">★ ${tour.rating}</span>
          <span class="tour-departure">📅 Khởi hành: ${escapeHtml(depLabel)}</span>
        </div>
        <div class="tour-body">
          <div class="tour-meta">
            <span>📍 ${escapeHtml(tour.location)}</span>
            <span>•</span>
            <span>🕒 ${escapeHtml(tour.duration)}</span>
            ${transportHtml}
          </div>
          <h4 class="tour-title">${escapeHtml(tour.title)}</h4>
          ${optionsPreviewHtml}
          <div class="tour-footer">
            <div>
              ${isMulti ? `<span class="price-from-label">Giá chỉ từ</span>` : ""}
              ${tour.oldPrice ? `<span class="old-price">${escapeHtml(tour.oldPrice)}</span>` : ""}
              <strong class="new-price">${escapeHtml(tour.price)}</strong>
            </div>
            <button class="tour-cta" type="button">${
              isMulti ? `Chọn lộ trình (${opts.length})` : "Xem chi tiết"
            }</button>
          </div>
        </div>
      </article>`;
  }

  function updateLoadMoreControl() {
    const wrap = $("tourLoadMoreWrap");
    if (!wrap) return;
    const remaining = filteredTours.length - renderedCount;
    if (remaining <= 0) {
      wrap.style.display = "none";
      wrap.innerHTML = "";
      if (loadMoreObserver) loadMoreObserver.disconnect();
      return;
    }
    wrap.style.display = "block";
    wrap.innerHTML = `<button type="button" class="load-more-btn" id="tourLoadMoreBtn">Xem thêm ${Math.min(
      PAGE_SIZE,
      remaining
    )} ưu đãi (còn ${remaining})</button>`;
    const btn = $("tourLoadMoreBtn");
    if (btn) btn.addEventListener("click", renderNextBatch);

    if ("IntersectionObserver" in window) {
      if (loadMoreObserver) loadMoreObserver.disconnect();
      loadMoreObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((en) => en.isIntersecting)) {
            renderNextBatch();
          }
        },
        { rootMargin: "360px 0px" }
      );
      loadMoreObserver.observe(wrap);
    }
  }

  function renderNextBatch() {
    if (renderedCount >= filteredTours.length) return;
    const slice = filteredTours.slice(renderedCount, renderedCount + PAGE_SIZE);
    const startIdx = renderedCount;
    renderedCount += slice.length;
    const html = slice.map((tour, i) => buildTourCardHtml(tour, startIdx + i)).join("");
    $("tourList").insertAdjacentHTML("beforeend", html);
    updateLoadMoreControl();
  }

  function renderTours() {
    filteredTours =
      activeCategory === "all"
        ? tours
        : tours.filter((t) => Array.isArray(t.category) && t.category.includes(activeCategory));

    $("tourCount").textContent = `${filteredTours.length} ưu đãi`;
    renderedCount = 0;

    if (filteredTours.length === 0) {
      $("tourList").innerHTML = `
        <div class="empty-state">
          <p>Hiện chưa có tour mới ở mục này.</p>
          <button class="tour-cta" type="button" id="emptyConsultBtn">Nhận báo giá theo yêu cầu</button>
        </div>`;
      updateLoadMoreControl();
      const btn = $("emptyConsultBtn");
      if (btn) btn.addEventListener("click", () => openConsultModal(""));
      return;
    }

    $("tourList").innerHTML = "";
    renderNextBatch();
  }

  function getTourCode(tour) {
    if (tour && tour.tourCode && String(tour.tourCode).trim()) {
      return String(tour.tourCode).trim();
    }
    const idx = tours.findIndex((t) => t.id === (tour && tour.id));
    if (idx >= 0) return `RR-${String(idx + 1).padStart(3, "0")}`;
    return tour && tour.id ? String(tour.id).toUpperCase() : "RR-000";
  }

  function cleanScheduleText(raw) {
    return String(raw || "")
      .replace(/^(?:khởi\s*hành|kh)\s*:?\s*/i, "")
      .replace(/\s*(?:👉|=>|==>|💰)\s*giá.*$/i, "")
      .trim();
  }

  function buildTourZaloMessage(tour, opt) {
    if (!tour) return "";
    const code = getTourCode(tour);
    const rawSched =
      opt && opt.schedule && opt.schedule !== "Liên hệ lịch gần nhất"
        ? cleanScheduleText(opt.schedule)
        : "";
    const dep = rawSched || getDepartureLabel(tour);
    const lines = [`Chào ${brand.name}, mình muốn giữ ưu đãi tour này:`];
    lines.push(`• Mã tour: ${code}`);
    lines.push(`• Tour: ${tour.title}`);
    if (opt) {
      lines.push(`• Lộ trình đã chọn: ${opt.name || opt.route}`);
      lines.push(`• Phương tiện: ${opt.transport || tour.transport || "Theo chương trình"}`);
      lines.push(`• Thời gian: ${opt.duration || tour.duration}`);
      lines.push(`• Khởi hành: ${dep}`);
      lines.push(`• Điểm đến: ${opt.location || tour.location}`);
      lines.push(`• Giá ưu đãi: ${opt.price || tour.price}`);
    } else {
      lines.push(`• Điểm đến: ${tour.location}`);
      lines.push(`• Thời gian: ${tour.duration}`);
      lines.push(`• Phương tiện: ${tour.transport || "Du lịch trọn gói"}`);
      lines.push(`• Khởi hành: ${dep}`);
      lines.push(`• Giá ưu đãi: ${tour.price}`);
    }
    lines.push("Tư vấn và giữ chỗ giúp mình nhé!");
    return lines.join("\n");
  }

  function updateModalZaloDraft() {
    if (!selectedTour) return;
    const msg = buildTourZaloMessage(selectedTour, selectedOption);
    const draftEl = $("modalZaloDraftText");
    if (draftEl) draftEl.textContent = msg;
    const smsBtn = $("modalSmsBtn");
    if (smsBtn) smsBtn.href = buildSmsHref(brand.hotline, msg);
  }

  function applySelectedOption(tour, optIndex) {
    const opts = Array.isArray(tour.options) ? tour.options : [];
    const opt = opts[optIndex];
    if (!opt) return;
    selectedOption = opt;

    // Đánh dấu thẻ đang chọn
    const cards = $("modalOptionsList").querySelectorAll(".option-card");
    cards.forEach((c, idx) => c.classList.toggle("active", idx === optIndex));

    // Cập nhật thông tin theo đúng gói khách vừa bấm
    $("modalLocation").textContent = `📍 ${opt.location || tour.location}`;
    $("modalDuration").textContent = `🕒 ${opt.duration || tour.duration}`;
    $("modalTransport").textContent = opt.transport || tour.transport || "🚌 Trọn gói";
    $("modalPricePrefix").textContent = `Giá gói ${optIndex + 1}/${opts.length}`;
    $("modalPrice").textContent = opt.price || tour.price;

    if (opt.image) {
      $("modalImg").src = opt.image;
    }

    $("modalOptionSummary").innerHTML = `
      <div><strong>🗺️ Lộ trình:</strong> ${escapeHtml(opt.route || opt.name)}</div>
      <div><strong>🚘 Phương tiện:</strong> ${escapeHtml(opt.transport || tour.transport || "Theo chương trình")}</div>
      <div><strong>📅 Khởi hành:</strong> ${escapeHtml(opt.schedule || "Liên hệ lịch gần nhất")}</div>
    `;

    const details = Array.isArray(opt.details) && opt.details.length > 0 ? opt.details : tour.highlights;
    $("modalHighlightsHeading").textContent = `Chi tiết Lựa chọn ${optIndex + 1}`;
    $("modalHighlights").innerHTML = details.map((d) => `<li>${escapeHtml(d)}</li>`).join("");
    updateModalZaloDraft();
  }

  function openTourModal(tour) {
    selectedTour = tour;
    selectedOption = null;

    $("modalImg").src = tour.image;
    $("modalImg").alt = tour.title;
    $("modalTag").textContent = tour.tag;
    $("modalLocation").textContent = `📍 ${tour.location}`;
    $("modalDuration").textContent = `🕒 ${tour.duration}`;
    $("modalRating").textContent = `★ ${tour.rating}`;
    const codeEl = $("modalTourCode");
    if (codeEl) codeEl.textContent = `Mã: ${getTourCode(tour)}`;
    $("modalTransport").textContent = tour.transport || "🚌 Du lịch trọn gói";
    const depEl = $("modalDeparture");
    if (depEl) {
      depEl.textContent = `📅 Khởi hành: ${getDepartureLabel(tour)}`;
    }
    $("modalTitle").textContent = tour.title;
    $("modalDesc").textContent = tour.description;
    $("modalOldPrice").textContent = tour.oldPrice || "";
    $("modalPricePrefix").textContent = "Giá ưu đãi";
    $("modalPrice").textContent = tour.price;
    $("modalZaloBtn").href = brand.zaloUrl;

    const opts = Array.isArray(tour.options) ? tour.options : [];
    if (opts.length >= 2) {
      $("modalOptionsWrap").style.display = "block";
      $("modalOptionsHeading").textContent = `Chọn lộ trình & phương tiện (${opts.length})`;
      $("modalOptionsList").innerHTML = opts
        .map(
          (opt, idx) => `
          <button class="option-card ${idx === 0 ? "active" : ""}" type="button" data-opt-idx="${idx}">
            <div class="opt-top">
              <span class="opt-check">✓</span>
              <span class="opt-name">${idx + 1}. ${escapeHtml(opt.name)}</span>
              <span class="opt-price">${escapeHtml(opt.price)}</span>
            </div>
            <div class="opt-badges">
              <span class="opt-meta-tag">${escapeHtml(opt.transport)}</span>
              ${
                opt.duration && opt.duration !== "Lịch trình linh hoạt"
                  ? `<span class="opt-meta-tag">🕒 ${escapeHtml(opt.duration)}</span>`
                  : ""
              }
              <span class="opt-meta-tag">📍 ${escapeHtml(opt.location)}</span>
            </div>
          </button>`
        )
        .join("");

      $("modalOptionsList").onclick = (ev) => {
        const btn = ev.target.closest("[data-opt-idx]");
        if (!btn) return;
        applySelectedOption(tour, Number(btn.dataset.optIdx));
      };

      applySelectedOption(tour, 0);
    } else {
      $("modalOptionsWrap").style.display = "none";
      $("modalHighlightsHeading").textContent = "Điểm nổi bật & Bao gồm";
      $("modalHighlights").innerHTML = (tour.highlights || [])
        .map((h) => `<li>${escapeHtml(h)}</li>`)
        .join("");
      updateModalZaloDraft();
    }

    // Hiển thị nội dung đầy đủ của bài đăng gốc (đã thay SĐT sang 0936 806 488)
    if (tour.fullText && tour.fullText.length > 180) {
      $("modalFullTextWrap").style.display = "block";
      $("modalFullTextWrap").open = false;
      $("modalFullText").textContent = tour.fullText;
    } else {
      $("modalFullTextWrap").style.display = "none";
    }

    // Hiển thị thư viện ảnh bổ sung (tải lười để mở modal tức thì)
    const gallery = Array.isArray(tour.gallery) && tour.gallery.length > 1 ? tour.gallery : [];
    if (gallery.length > 0) {
      $("modalGalleryWrap").style.display = "block";
      $("modalGallery").innerHTML = gallery
        .map((src) => `<img class="gallery-thumb" src="${src}" loading="lazy" decoding="async" alt="${escapeHtml(tour.location)}" />`)
        .join("");
      $("modalGallery").onclick = (ev) => {
        const img = ev.target.closest(".gallery-thumb");
        if (img) $("modalImg").src = img.src;
      };
    } else {
      $("modalGalleryWrap").style.display = "none";
    }

    // Video du lịch chỉ nạp iframe khi khách bấm phát (tránh tải nặng YouTube ngay khi mở modal)
    pendingVideoUrl = tour.videoUrl || "";
    $("modalVideoFrame").src = "";
    $("modalVideoFrameWrap").style.display = "none";
    if (pendingVideoUrl) {
      $("modalVideoWrap").style.display = "block";
      $("modalVideoLoadBtn").style.display = "block";
    } else {
      $("modalVideoWrap").style.display = "none";
    }

    $("tourModal").classList.add("open");
    $("tourModal").setAttribute("aria-hidden", "false");
  }

  function closeModal(id) {
    $(id).classList.remove("open");
    $(id).setAttribute("aria-hidden", "true");
    if (id === "tourModal" && $("modalVideoFrame")) {
      $("modalVideoFrame").src = "";
    }
  }

  let lastQuoteText = "";

  function openConsultModal(defaultDest = "") {
    $("consultForm").style.display = "flex";
    $("consultSuccess").style.display = "none";
    $("consultDestination").value = defaultDest;
    // Tự điền lại tên & SĐT nếu khách đã từng nhập trước đó để bấm gửi siêu nhanh
    try {
      const savedName = localStorage.getItem("rrr_lead_name");
      const savedPhone = localStorage.getItem("rrr_lead_phone");
      const nameInput = $("consultForm").elements.namedItem("name");
      const phoneInput = $("consultForm").elements.namedItem("phone");
      if (savedName && nameInput && !nameInput.value) nameInput.value = savedName;
      if (savedPhone && phoneInput && !phoneInput.value) phoneInput.value = savedPhone;
    } catch {
      // ignore storage restrictions
    }
    const qZalo = $("consultQuickZalo");
    const qCall = $("consultQuickCall");
    if (qZalo) qZalo.href = brand.zaloUrl;
    if (qCall) qCall.href = `tel:${brand.hotline.replace(/\s+/g, "")}`;
    $("consultModal").classList.add("open");
    $("consultModal").setAttribute("aria-hidden", "false");
  }

  function buildQuoteMessage({ name, phone, destination, guests, note }) {
    const lines = [
      `[YÊU CẦU BÁO GIÁ - ${brand.name.toUpperCase()}]`,
      `• Khách hàng: ${name}`,
      `• SĐT / Zalo: ${phone}`,
      `• Quan tâm: ${destination || "Tư vấn tour / combo"}`,
      `• Số lượng: ${guests}`,
    ];
    if (note) lines.push(`• Ngày đi / Ghi chú: ${note}`);
    lines.push(`• Thời gian gửi: ${new Date().toLocaleString("vi-VN")}`);
    return lines.join("\n");
  }

  function buildSmsHref(phoneRaw, message) {
    const cleanPhone = String(phoneRaw || "").replace(/\s+/g, "");
    const ua = navigator.userAgent || "";
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const sep = isIOS ? "&" : "?";
    return `sms:${cleanPhone}${sep}body=${encodeURIComponent(message)}`;
  }

  function copyTextSync(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      ta.style.fontSize = "16px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      const ok = document.execCommand("copy");
      ta.blur();
      document.body.removeChild(ta);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
      return ok;
    } catch {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
      return false;
    }
  }

  function sendLeadToSellerBackground(payload, formattedMsg) {
    const notifyCfg = leadNotification || {};

    // 1. Kênh ưu tiên siêu tốc: ntfy.sh (1 HTTP request không preflight -> nổ thông báo về máy người bán trong < 1 giây)
    if (notifyCfg.ntfyTopic) {
      const ntfyTitle = `Báo giá mới: ${payload.name} (${payload.phone})`;
      const ntfyUrl = `https://ntfy.sh/${encodeURIComponent(
        notifyCfg.ntfyTopic
      )}?title=${encodeURIComponent(ntfyTitle)}&priority=4&tags=airplane,bell`;
      fetch(ntfyUrl, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: formattedMsg,
      }).catch(() => {});
    }

    // 2. Telegram Bot (< 0.5 giây nếu đã điền token & chatId)
    if (notifyCfg.telegramBotToken && notifyCfg.telegramChatId) {
      fetch(`https://api.telegram.org/bot${notifyCfg.telegramBotToken}/sendMessage`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: notifyCfg.telegramChatId,
          text: formattedMsg,
        }),
      }).catch(() => {});
    }

    // 3. Webhook tùy chọn (Google Sheets / Zapier / Make)
    if (notifyCfg.webhookUrl) {
      fetch(notifyCfg.webhookUrl, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, message: formattedMsg, brand: brand.name }),
      }).catch(() => {});
    }

    // 4. Lưu bản sao dự phòng qua Email FormSubmit (chạy ngầm không làm chậm thao tác của khách)
    if (notifyCfg.email) {
      fetch(`https://formsubmit.co/ajax/${encodeURIComponent(notifyCfg.email)}`, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          _subject: `[Báo Giá Mới] ${payload.name} - ${payload.phone} (${payload.guests})`,
          _template: "table",
          _captcha: "false",
          "Khách hàng": payload.name,
          "SĐT / Zalo": payload.phone,
          "Tour / Dịch vụ quan tâm": payload.destination || "Tư vấn tour / combo",
          "Số lượng khách": payload.guests,
          "Ngày đi / Ghi chú": payload.note || "Không có",
          "Thời gian gửi": new Date().toLocaleString("vi-VN"),
        }),
      }).catch(() => {});
    }
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function bindEvents() {
    $("categoryPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cat]");
      if (!btn) return;
      activeCategory = btn.dataset.cat;
      renderCategories();
      renderTours();
    });

    $("tourList").addEventListener("click", (e) => {
      const card = e.target.closest("[data-tour-id]");
      if (!card) return;
      const tour = tours.find((t) => t.id === card.dataset.tourId);
      if (tour) openTourModal(tour);
    });

    $("closeTourModal").addEventListener("click", () => closeModal("tourModal"));
    $("closeConsultModal").addEventListener("click", () => closeModal("consultModal"));

    $("modalVideoLoadBtn").addEventListener("click", () => {
      if (!pendingVideoUrl) return;
      $("modalVideoLoadBtn").style.display = "none";
      $("modalVideoFrameWrap").style.display = "block";
      $("modalVideoFrame").src = pendingVideoUrl;
    });

    ["tourModal", "consultModal"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        if (e.target.id === id) closeModal(id);
      });
    });

    $("modalCopyDraftBtn").addEventListener("click", () => {
      if (!selectedTour) return;
      const msg = buildTourZaloMessage(selectedTour, selectedOption);
      const ok = copyTextSync(msg);
      showToast(ok ? "Đã copy nội dung lộ trình & phương tiện!" : "Hãy bôi đen khung nội dung để copy nhé!");
    });

    $("modalZaloBtn").addEventListener("click", () => {
      if (!selectedTour) return;
      const quickMsg = buildTourZaloMessage(selectedTour, selectedOption);
      copyTextSync(quickMsg);
      showToast("Đã copy sẵn lộ trình & phương tiện! Vào Zalo bấm Dán để gửi nhé.");
    });

    $("modalConsultBtn").addEventListener("click", () => {
      closeModal("tourModal");
      const codePrefix = selectedTour ? `[${getTourCode(selectedTour)}] ` : "";
      if (selectedTour && selectedOption) {
        openConsultModal(
          `${codePrefix}${selectedTour.title} — [${selectedOption.name} | ${selectedOption.transport} | ${selectedOption.price}]`
        );
      } else {
        openConsultModal(selectedTour ? `${codePrefix}${selectedTour.title}` : "");
      }
    });

    $("stickyConsult").addEventListener("click", () => openConsultModal(""));

    let preferredChannel = "sms";
    [$("consultSubmitSms"), $("consultSubmitZalo")].forEach((btn) => {
      if (!btn) return;
      btn.addEventListener("click", () => {
        preferredChannel = btn.dataset.channel || "sms";
      });
    });

    $("consultForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const channel =
        (e.submitter && e.submitter.dataset && e.submitter.dataset.channel) ||
        preferredChannel ||
        "sms";

      const formData = new FormData(e.target);
      const payload = {
        name: String(formData.get("name") || "").trim(),
        phone: String(formData.get("phone") || "").trim(),
        destination: String(formData.get("destination") || "").trim(),
        guests: String(formData.get("guests") || "").trim(),
        note: String(formData.get("note") || "").trim(),
      };

      const formattedMsg = buildQuoteMessage(payload);
      const smsHref = buildSmsHref(brand.hotline, formattedMsg);
      lastQuoteText = formattedMsg;

      // Lưu tên & SĐT để khách mở lại form không phải gõ lại
      try {
        if (payload.name) localStorage.setItem("rrr_lead_name", payload.name);
        if (payload.phone) localStorage.setItem("rrr_lead_phone", payload.phone);
      } catch {
        // ignore storage errors
      }

      // Copy & gửi ngầm tức thì (< 1s qua ntfy/Telegram + backup Email) không chặn chuyển hướng
      sendLeadToSellerBackground(payload, formattedMsg);
      if (channel === "zalo") {
        copyTextSync(formattedMsg);
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(formattedMsg).catch(() => {});
      }

      const statusEl = $("consultDeliveryStatus");
      statusEl.className = "consult-status";
      statusEl.textContent =
        channel === "zalo"
          ? "✅ Đang tự động mở Zalo 0936 806 488 (nội dung đã copy sẵn, chỉ cần Dán và Gửi). Nếu chưa mở, bấm lại nút bên dưới:"
          : "✅ Đang tự động mở Tin nhắn SMS gửi tới 0936 806 488 với nội dung điền sẵn. Nếu chưa mở, bấm lại nút bên dưới:";

      $("consultSummaryBox").textContent = formattedMsg;
      $("consultSendZalo").href = brand.zaloUrl;
      $("consultSendSms").href = smsHref;

      $("consultForm").style.display = "none";
      $("consultSuccess").style.display = "block";
      e.target.reset();

      // Tự động nhảy ngay sang SMS hoặc Zalo trong cùng sự kiện bấm nút (tránh trình duyệt di động chặn popup)
      if (channel === "zalo") {
        showToast("Đã copy yêu cầu — đang tự động mở Zalo...");
        const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
        if (isMobile) {
          window.location.href = brand.zaloUrl;
        } else {
          const opened = window.open(brand.zaloUrl, "_blank", "noopener");
          if (!opened) window.location.href = brand.zaloUrl;
        }
      } else {
        showToast("Đang mở tin nhắn SMS tới 0936 806 488...");
        window.location.href = smsHref;
      }
    });

    $("consultSendZalo").addEventListener("click", () => {
      if (lastQuoteText) {
        copyToClipboard(lastQuoteText).then((ok) => {
          if (ok) showToast("Đã copy nội dung báo giá! Dán vào khung chat Zalo nhé.");
        });
      }
    });

    $("consultCopyBtn").addEventListener("click", async () => {
      if (!lastQuoteText) return;
      const ok = await copyToClipboard(lastQuoteText);
      showToast(ok ? "Đã copy nội dung báo giá!" : "Hãy bôi đen khung nội dung để copy nhé!");
    });

    $("consultAgainBtn").addEventListener("click", () => {
      $("consultSuccess").style.display = "none";
      $("consultForm").style.display = "flex";
    });

    $("shareTopBtn").addEventListener("click", async () => {
      const shareData = {
        title: brand.name,
        text: brand.tagline,
        url: window.location.href,
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
          return;
        } catch {
          // fallback below
        }
      }
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast("Đã copy link trang Bio!");
      } catch {
        showToast("Hãy copy đường dẫn trên thanh địa chỉ nhé!");
      }
    });
  }

  renderProfile();
  renderQuickLinks();
  renderCategories();
  renderTours();
  bindEvents();
  refreshToursLive();
})();
