import {
  activeSession,
  ApiError,
  call,
  listSessions,
  removeSession,
  setActive,
} from "./api.js";
import { uploadFile } from "./upload.js";

const $ = (id) => document.getElementById(id);
const MAX_SIZE = 4 * 1024 * 1024 * 1024;
const MAX_SECONDS = 10 * 60;
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];

const STATUS_TEXT = {
  PROCESSING_UPLOAD: "TikTok sedang memproses video. Ini bisa beberapa menit.",
  PROCESSING_DOWNLOAD: "TikTok sedang memproses video. Ini bisa beberapa menit.",
  SEND_TO_USER_INBOX:
    "Draf sudah masuk. Buka notifikasi kotak masuk di aplikasi TikTok untuk melihat dan memposting.",
  PUBLISH_COMPLETE: "Sudah diposting dari aplikasi TikTok.",
  FAILED: "Gagal.",
};

const FAIL_TEXT = {
  file_format_check_failed: "format video tidak didukung",
  duration_check_failed: "durasi video di luar batas",
  frame_rate_check_failed: "frame rate tidak didukung (harus 23 sampai 60 fps)",
  picture_size_check_failed: "ukuran gambar tidak didukung (360 sampai 4096 piksel)",
  internal: "gangguan sementara di TikTok, coba lagi nanti",
  auth_removed: "izin aplikasi dicabut saat proses berjalan",
  spam_risk_too_many_posts: "batas posting 24 jam tercapai",
  spam_risk_user_banned_from_posting: "akun sedang dilarang memposting",
  spam_risk_text: "teks ditandai spam oleh TikTok",
  spam_risk: "permintaan ditandai berisiko oleh TikTok",
};

let session = null;
let file = null;
let videoSeconds = 0;

function showError(el, text) {
  el.textContent = text;
  el.classList.remove("hidden");
}

function statusText(status, reason) {
  if (status === "FAILED") return "Gagal: " + (FAIL_TEXT[reason] || reason || "tidak diketahui") + ".";
  return STATUS_TEXT[status] || status || "-";
}

function goLogin() {
  location.replace("index.html");
}

function handleAuthError(e) {
  if (e instanceof ApiError && (e.code === "relogin" || e.code === "no_session")) {
    removeSession(session);
    goLogin();
    return true;
  }
  return false;
}

async function loadAccount() {
  const s = activeSession();
  if (!s) return goLogin();
  session = s.session;
  try {
    const r = await call("GET", "/me", undefined, session);
    $("who").textContent = r.account.display_name || "(tanpa nama)";
    if (r.account.avatar_url) $("avatar").src = r.account.avatar_url;
    if (!r.account.can_upload) {
      showError($("composeMsg"), "Izin unggah video belum diberikan. Keluar lalu masuk lagi dan izinkan.");
    }
  } catch (e) {
    if (!handleAuthError(e)) showError($("composeMsg"), e.message);
  }
  const list = listSessions();
  if (list.length > 1) {
    const sel = $("switch");
    sel.innerHTML = "";
    for (const it of list) {
      const o = document.createElement("option");
      o.value = it.session;
      o.textContent = it.display_name;
      o.selected = it.session === session;
      sel.appendChild(o);
    }
    sel.classList.remove("hidden");
  }
}

async function loadHistory() {
  try {
    const r = await call("GET", "/uploads", undefined, session);
    const body = $("history");
    body.innerHTML = "";
    if (!r.uploads.length) {
      body.innerHTML = '<tr><td colspan="3" class="note">Belum ada.</td></tr>';
      return;
    }
    for (const u of r.uploads) {
      const tr = document.createElement("tr");
      for (const text of [
        u.file_name,
        new Date(u.created_at).toLocaleString("id-ID"),
        statusText(u.status, u.fail_reason),
      ]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
  } catch (e) {
    handleAuthError(e);
  }
}

function updateSendButton() {
  $("send").disabled = !(file && $("consent").checked);
}

function pickFile(f) {
  const msg = $("composeMsg");
  msg.classList.add("hidden");
  file = null;
  videoSeconds = 0;
  $("preview").classList.add("hidden");
  $("fileMeta").textContent = "";
  if (!f) return updateSendButton();
  if (!TYPES.includes(f.type)) {
    showError(msg, "Format harus MP4, MOV, atau WebM.");
    return updateSendButton();
  }
  if (f.size > MAX_SIZE) {
    showError(msg, "File lebih dari 4 GB.");
    return updateSendButton();
  }
  const v = $("preview");
  if (v.src) URL.revokeObjectURL(v.src);
  v.src = URL.createObjectURL(f);
  v.classList.remove("hidden");
  v.onloadedmetadata = () => {
    videoSeconds = v.duration || 0;
    const mb = (f.size / 1024 / 1024).toFixed(1);
    const m = Math.floor(videoSeconds / 60);
    const s = Math.round(videoSeconds % 60).toString().padStart(2, "0");
    $("fileMeta").textContent = `${f.name} · ${mb} MB · ${m}:${s}`;
    if (videoSeconds > MAX_SECONDS) {
      showError(msg, "Video lebih dari 10 menit, batas TikTok untuk unggahan API.");
      file = null;
    }
    updateSendButton();
  };
  file = f;
  updateSendButton();
}

async function pollStatus(publishId) {
  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000)); // batas TikTok 30 cek per menit
    try {
      const r = await call("POST", "/upload/status", { publish_id: publishId }, session);
      const box = $("stateMsg");
      box.textContent = statusText(r.status, r.fail_reason);
      if (r.status === "FAILED") box.className = "msg err";
      if (r.status === "SEND_TO_USER_INBOX" || r.status === "PUBLISH_COMPLETE") box.className = "msg ok";
      if (["SEND_TO_USER_INBOX", "PUBLISH_COMPLETE", "FAILED"].includes(r.status)) return;
    } catch (e) {
      if (handleAuthError(e)) return;
    }
  }
  $("stateMsg").textContent = "Belum ada kabar dari TikTok. Cek kotak masuk aplikasi TikTok nanti.";
}

async function send() {
  if (!file || !$("consent").checked) return;
  $("send").disabled = true;
  $("compose").classList.add("hidden");
  $("progressCard").classList.remove("hidden");
  $("again").classList.add("hidden");
  const box = $("stateMsg");
  box.className = "msg info";
  box.textContent = "Meminta alamat unggah ke TikTok...";
  try {
    const init = await call("POST", "/upload/init", {
      file_name: file.name,
      file_size: file.size,
      file_type: file.type,
      consent: true,
    }, session);
    box.textContent = "Mengirim video...";
    await uploadFile(file, init, session, (done, total) => {
      $("bar").value = Math.round((done / total) * 100);
    });
    box.textContent = STATUS_TEXT.PROCESSING_UPLOAD;
    await pollStatus(init.publish_id);
  } catch (e) {
    if (handleAuthError(e)) return;
    box.className = "msg err";
    box.textContent = e.message;
  }
  $("again").classList.remove("hidden");
  loadHistory();
}

$("file").addEventListener("change", (e) => pickFile(e.target.files[0]));
$("consent").addEventListener("change", updateSendButton);
$("send").addEventListener("click", send);
$("again").addEventListener("click", () => {
  $("progressCard").classList.add("hidden");
  $("compose").classList.remove("hidden");
  $("bar").value = 0;
  $("file").value = "";
  $("consent").checked = false;
  pickFile(null);
});
$("copyCaption").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("caption").value);
    $("copyCaption").textContent = "Tersalin";
    setTimeout(() => ($("copyCaption").textContent = "Salin caption"), 1500);
  } catch {
    $("caption").select();
  }
});
$("switch").addEventListener("change", (e) => {
  setActive(e.target.value);
  location.reload();
});
$("addAccount").addEventListener("click", () => {
  location.href = "index.html";
});
$("logout").addEventListener("click", async () => {
  try {
    await call("POST", "/logout", undefined, session);
  } catch {
    // Tetap hapus dari browser.
  }
  removeSession(session);
  listSessions().length ? location.reload() : goLogin();
});
$("deleteAccount").addEventListener("click", async () => {
  if (!confirm("Putuskan akun ini dan hapus semua datanya dari aplikasi? Video di TikTok tidak terhapus.")) {
    return;
  }
  try {
    await call("POST", "/account/delete", undefined, session);
  } catch (e) {
    if (!handleAuthError(e)) return alert(e.message);
  }
  removeSession(session);
  listSessions().length ? location.reload() : goLogin();
});

await loadAccount();
await loadHistory();
