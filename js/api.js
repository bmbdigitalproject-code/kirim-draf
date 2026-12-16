// Penghubung ke Edge Function dan penyimpan sesi di browser.
// Sesi = token acak dari server; token TikTok tidak pernah sampai ke browser.

const KEY_SESSIONS = "tp_sessions";
const KEY_ACTIVE = "tp_active";

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function base() {
  const url = globalThis.TP_CONFIG && globalThis.TP_CONFIG.functionsUrl;
  if (!url || url.includes("GANTI_REF_PROYEK")) {
    throw new ApiError("config", "Alamat server belum diisi di js/config.js.", 0);
  }
  return url.replace(/\/$/, "");
}

export function listSessions() {
  try {
    return JSON.parse(localStorage.getItem(KEY_SESSIONS) || "[]");
  } catch {
    return [];
  }
}

function saveSessions(list) {
  localStorage.setItem(KEY_SESSIONS, JSON.stringify(list));
}

export function activeSession() {
  const list = listSessions();
  const i = Number(localStorage.getItem(KEY_ACTIVE) || 0);
  return list[i] || list[0] || null;
}

export function setActive(session) {
  const i = listSessions().findIndex((s) => s.session === session);
  if (i >= 0) localStorage.setItem(KEY_ACTIVE, String(i));
}

export function addSession(session, account) {
  const list = listSessions().filter((s) => s.display_name !== account.display_name);
  list.push({ session, display_name: account.display_name, avatar_url: account.avatar_url });
  saveSessions(list);
  localStorage.setItem(KEY_ACTIVE, String(list.length - 1));
}

export function removeSession(session) {
  saveSessions(listSessions().filter((s) => s.session !== session));
  localStorage.setItem(KEY_ACTIVE, "0");
}

export async function call(method, path, body, session) {
  let res;
  try {
    res = await fetch(base() + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(session ? { Authorization: "Bearer " + session } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError("network", "Tidak bisa menghubungi server. Cek internet.", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    const err = data.error || {};
    throw new ApiError(err.code || "http_" + res.status, err.message || "Galat " + res.status, res.status);
  }
  return data;
}
