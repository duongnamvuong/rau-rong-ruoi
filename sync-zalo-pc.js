const fs = require("fs");
const path = require("path");
const { execFileSync, execSync } = require("child_process");
const {
  isClosedMessage,
  isTourPost,
  parseTourMessage,
  pruneExpiredTours,
  removeClosedToursByMessage,
  syncToursToWeb,
  loadExistingTours,
} = require("./parser");
const { assignTourCodes, updateRealTimeReports } = require("./report-logger");
const { enrichTourMedia } = require("./media-enricher");

const ROOT_DIR = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "tool-config.json"), "utf8"));

function runAD(args) {
  const out = execFileSync("cmd.exe", ["/c", "agent-desktop", ...args], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function getZaloWindow() {
  const res = runAD(["list-windows"]);
  const wins = res.data || [];
  return wins.find((w) => (w.app_name || "").toLowerCase() === "zalo.exe" && w.visible);
}

function findGroupCoords(win, keyword) {
  const res = runAD(["find", "--window-id", win.id, "--name", keyword]);
  const matches = (res.data && res.data.matches) || [];
  // Chọn phần tử nằm ở cột danh sách hội thoại bên trái (x < win.bounds.x + 500)
  const hit = matches.find(
    (m) => m.bounds && m.bounds.x < win.bounds.x + 500 && m.bounds.width > 40
  );
  if (!hit) return null;
  const rx = Math.round(hit.bounds.x - win.bounds.x + hit.bounds.width / 2);
  const ry = Math.round(hit.bounds.y - win.bounds.y + hit.bounds.height / 2);
  return { name: (hit.name || keyword).replace(/\u00a0/g, " ").trim(), rx, ry };
}

function readChatMessages(win) {
  const res = runAD(["find", "--window-id", win.id, "--role", "statictext", "--limit", "500"]);
  const matches = (res.data && res.data.matches) || [];
  const chatXMin = win.bounds.x + 520;
  const chatYMin = win.bounds.y + 80;
  const chatYMax = win.bounds.y + win.bounds.height - 130;

  // Lọc text trong khung nội dung tin nhắn bên phải
  const items = matches
    .filter(
      (m) =>
        m.bounds &&
        m.name &&
        m.name.trim().length > 1 &&
        m.bounds.x >= chatXMin &&
        m.bounds.y >= chatYMin &&
        m.bounds.y <= chatYMax &&
        !/^[\ue000-\uf8ff]+$/.test(m.name.trim())
    )
    .sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);

  // Gom các dòng gần nhau theo trục Y thành từng khối tin nhắn
  const blocks = [];
  let current = [];
  let lastY = -9999;

  for (const it of items) {
    const text = it.name.replace(/\u00a0/g, " ").trim();
    if (it.bounds.y - lastY > 52 && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
    current.push(text);
    lastY = it.bounds.y + it.bounds.height;
  }
  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks;
}

async function main() {
  const win = getZaloWindow();
  if (!win) {
    console.error("Không tìm thấy cửa sổ Zalo PC đang mở!");
    process.exit(1);
  }

  console.log(`[Zalo PC] Đã kết nối cửa sổ Zalo (${win.id})`);
  const before = loadExistingTours(ROOT_DIR);
  let tours = pruneExpiredTours(before);
  const deletedEvents = before
    .filter((b) => !tours.some((a) => a.id === b.id))
    .map((t) => ({ ...t, reason: "Đã tự động xóa (Qua ngày khởi hành)" }));

  const keywords = cfg.targetGroupKeywords || [
    "TOUR GIỜ CHÓT",
    "NỘI ĐỊA - CTV",
    "ĐỐI TÁC EM KHÁNH",
    "VÂN NAM TOUR",
  ];

  let addedCount = 0;

  for (const kw of keywords) {
    const group = findGroupCoords(win, kw);
    if (!group) {
      console.log(`[Zalo PC] Không thấy nhóm khớp "${kw}" trên màn hình hiện tại.`);
      continue;
    }

    console.log(`[Zalo PC] Đang mở nhóm: ${group.name} (${group.rx},${group.ry})`);
    runAD(["mouse-click", "--window-id", win.id, "--window-xy", `${group.rx},${group.ry}`]);
    runAD(["wait", "900"]);

    const blocks = readChatMessages(win);
    console.log(`  -> Đọc được ${blocks.length} khối tin nhắn trong "${group.name}".`);

    for (const block of blocks) {
      if (isClosedMessage(block, cfg)) {
        const remaining = removeClosedToursByMessage(tours, block);
        if (remaining.length < tours.length) {
          const removed = tours
            .filter((t) => !remaining.some((r) => r.id === t.id))
            .map((t) => ({ ...t, reason: "Đã tự động xóa (Nhóm báo đóng/hết chỗ)" }));
          deletedEvents.push(...removed);
          tours = remaining;
        }
        continue;
      }

      if (isTourPost(block, cfg)) {
        const lines = block.split("\n");
        const senderGuess =
          lines[0] && lines[0].length < 40 && !/tour|combo|giá/i.test(lines[0])
            ? lines[0]
            : "Đối tác nhóm Zalo";
        const base = parseTourMessage(
          { text: block, groupName: group.name, senderName: senderGuess },
          cfg
        );
        const enriched = await enrichTourMedia(base, false);
        const idx = tours.findIndex((t) => t.id === enriched.id);
        if (idx === -1) {
          tours.unshift(enriched);
          addedCount++;
          console.log(`  + [Tour mới] ${enriched.title} (${enriched.category.join(",")})`);
        } else {
          tours[idx] = { ...tours[idx], ...enriched };
        }
      }
    }
  }

  tours = assignTourCodes(pruneExpiredTours(tours).slice(0, cfg.maxTours || 30), ROOT_DIR);
  syncToursToWeb(tours, ROOT_DIR);
  await updateRealTimeReports(tours, deletedEvents, ROOT_DIR, cfg);
  console.log(
    `[Done] Thêm mới: ${addedCount} tour | Tổng đang hiển thị: ${tours.length} tour | Đã đồng bộ Google Trang tính & CSV.`
  );

  if (cfg.autoGitPush && addedCount > 0) {
    try {
      execSync("git add tours-data.js tours-data.json", { cwd: ROOT_DIR, stdio: "ignore" });
      const diff = execSync("git status --porcelain tours-data.js tours-data.json", {
        cwd: ROOT_DIR,
        encoding: "utf8",
      }).trim();
      if (diff) {
        execSync('git commit -m "chore: sync active tours from 4 Zalo groups"', {
          cwd: ROOT_DIR,
          stdio: "ignore",
        });
        execSync("git push", { cwd: ROOT_DIR, stdio: "ignore" });
        console.log("[GitHub] Đã tự động đẩy tour mới lên GitHub Pages!");
      }
    } catch (e) {
      console.warn("[GitHub] Không thể auto-push:", e.message);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
