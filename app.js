(function () {
  const { brand, stats, socials, promo, quickLinks, categories, tours: defaultTours } = BIO_CONFIG;
  const rawTours = Array.isArray(window.AUTO_TOURS) && window.AUTO_TOURS.length > 0
    ? window.AUTO_TOURS
    : defaultTours;

  function getActiveTours() {
    const now = Date.now();
    return rawTours.filter((t) => {
      if (t.status === "closed" || t.status === "expired") return false;
      if (t.expiresAt) {
        const exp = new Date(t.expiresAt).getTime();
        if (!Number.isNaN(exp) && exp < now) return false;
      }
      return true;
    });
  }

  let tours = getActiveTours();
  let activeCategory = "all";
  let selectedTour = null;

  const $ = (id) => document.getElementById(id);

  const SOCIAL_LABELS = {
    tiktok: "TT",
    facebook: "FB",
    instagram: "IG",
    youtube: "YT",
    zalo: "Zalo",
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
    $("brandLocation").textContent = `📍 ${brand.location}`;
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
      <a class="social-btn" href="${s.url}" target="_blank" rel="noopener" aria-label="${s.name}" title="${s.name}">
        ${SOCIAL_LABELS[s.icon] || s.name.slice(0, 2)}
      </a>`
      )
      .join("");
  }

  function renderPromo() {
    $("promoBadge").textContent = promo.badge;
    $("promoTitle").textContent = promo.title;
    $("promoSubtitle").textContent = promo.subtitle;
    $("voucherCode").textContent = promo.voucherCode;

    $("copyVoucherBtn").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(promo.voucherCode);
        showToast(`Đã copy mã ưu đãi: ${promo.voucherCode}`);
      } catch {
        showToast(`Mã ưu đãi của bạn: ${promo.voucherCode}`);
      }
    });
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

  function renderTours() {
    const filtered =
      activeCategory === "all"
        ? tours
        : tours.filter((t) => t.category.includes(activeCategory));

    $("tourCount").textContent = `${filtered.length} ưu đãi`;
    if (filtered.length === 0) {
      $("tourList").innerHTML = `
        <div class="empty-state">
          <p>Hiện chưa có tour mới ở mục này.</p>
          <button class="tour-cta" type="button" id="emptyConsultBtn">Nhận báo giá theo yêu cầu</button>
        </div>`;
      const btn = $("emptyConsultBtn");
      if (btn) btn.addEventListener("click", () => openConsultModal(""));
      return;
    }
    $("tourList").innerHTML = filtered
      .map(
        (tour) => `
      <article class="tour-card" data-tour-id="${tour.id}">
        <div class="tour-media">
          <img src="${tour.image}" alt="${tour.title}" loading="lazy" />
          <span class="tour-tag">${tour.tag}</span>
          <span class="tour-rating">★ ${tour.rating}</span>
        </div>
        <div class="tour-body">
          <div class="tour-meta">
            <span>📍 ${tour.location}</span>
            <span>•</span>
            <span>🕒 ${tour.duration}</span>
          </div>
          <h4 class="tour-title">${tour.title}</h4>
          <div class="tour-footer">
            <div>
              <span class="old-price">${tour.oldPrice}</span>
              <strong class="new-price">${tour.price}</strong>
            </div>
            <button class="tour-cta" type="button">Xem chi tiết</button>
          </div>
        </div>
      </article>`
      )
      .join("");
  }

  function openTourModal(tour) {
    selectedTour = tour;
    $("modalImg").src = tour.image;
    $("modalImg").alt = tour.title;
    $("modalTag").textContent = tour.tag;
    $("modalLocation").textContent = `📍 ${tour.location}`;
    $("modalDuration").textContent = `🕒 ${tour.duration}`;
    $("modalRating").textContent = `★ ${tour.rating}`;
    $("modalTitle").textContent = tour.title;
    $("modalDesc").textContent = tour.description;
    $("modalOldPrice").textContent = tour.oldPrice;
    $("modalPrice").textContent = tour.price;
    $("modalHighlights").innerHTML = tour.highlights.map((h) => `<li>${h}</li>`).join("");
    $("modalZaloBtn").href = brand.zaloUrl;

    // Hiển thị thư viện ảnh bổ sung
    const gallery = Array.isArray(tour.gallery) && tour.gallery.length > 1 ? tour.gallery : [];
    if (gallery.length > 0) {
      $("modalGalleryWrap").style.display = "block";
      $("modalGallery").innerHTML = gallery
        .map((src) => `<img class="gallery-thumb" src="${src}" alt="${tour.location}" />`)
        .join("");
      $("modalGallery").onclick = (ev) => {
        const img = ev.target.closest(".gallery-thumb");
        if (img) $("modalImg").src = img.src;
      };
    } else {
      $("modalGalleryWrap").style.display = "none";
    }

    // Hiển thị video du lịch nhúng
    if (tour.videoUrl) {
      $("modalVideoWrap").style.display = "block";
      $("modalVideoFrame").src = tour.videoUrl;
    } else {
      $("modalVideoWrap").style.display = "none";
      $("modalVideoFrame").src = "";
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

  function openConsultModal(defaultDest = "") {
    $("consultDestination").value = defaultDest;
    $("consultModal").classList.add("open");
    $("consultModal").setAttribute("aria-hidden", "false");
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

    ["tourModal", "consultModal"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        if (e.target.id === id) closeModal(id);
      });
    });

    $("modalConsultBtn").addEventListener("click", () => {
      closeModal("tourModal");
      openConsultModal(selectedTour ? selectedTour.title : "");
    });

    $("stickyConsult").addEventListener("click", () => openConsultModal(""));

    $("consultForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const formData = new FormData(e.target);
      const name = formData.get("name");
      closeModal("consultModal");
      e.target.reset();
      showToast(`Cảm ơn ${name}! Chúng tôi sẽ liên hệ ngay.`);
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
  renderPromo();
  renderQuickLinks();
  renderCategories();
  renderTours();
  bindEvents();
})();
