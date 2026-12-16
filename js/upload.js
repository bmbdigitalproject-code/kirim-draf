// Kirim file video ke TikTok per potongan, sesuai rencana dari server.
// Cara utama: browser langsung PUT ke alamat unggah TikTok (FILE_UPLOAD).
// Cadangan: kalau browser ditolak (CORS), potongan lewat Edge Function.
// Catatan: apakah TikTok mengizinkan PUT langsung dari browser BELUM dicek.

import { base } from "./api.js";

/** Rentang byte tiap potongan; sisa byte masuk potongan terakhir. */
export function ranges(plan) {
  const out = [];
  for (let i = 0; i < plan.total_chunk_count; i++) {
    const start = i * plan.chunk_size;
    const end = i === plan.total_chunk_count - 1 ? plan.video_size - 1 : start + plan.chunk_size - 1;
    out.push({ index: i, start, end });
  }
  return out;
}

async function putDirect(uploadUrl, blob, r, total, type) {
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": type, "Content-Range": `bytes ${r.start}-${r.end}/${total}` },
    body: blob,
  });
  if (!res.ok) throw new Error("TikTok menolak potongan " + (r.index + 1) + " (" + res.status + ").");
}

async function putViaServer(publishId, session, blob, r, total, type) {
  const res = await fetch(base() + "/upload/chunk?publish_id=" + encodeURIComponent(publishId), {
    method: "PUT",
    headers: {
      Authorization: "Bearer " + session,
      "Content-Type": type,
      "Content-Range": `bytes ${r.start}-${r.end}/${total}`,
    },
    body: blob,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data.error && data.error.message) || "Unggah lewat server gagal (" + res.status + ").");
  }
}

/**
 * @param {File} file
 * @param {{publish_id:string, upload_url:string, chunk_size:number, total_chunk_count:number, video_size:number}} init
 * @param {string} session
 * @param {(done:number, total:number)=>void} onProgress
 */
export async function uploadFile(file, init, session, onProgress) {
  const type = file.type || "video/mp4";
  let viaServer = false;
  const parts = ranges(init);
  for (const r of parts) {
    const blob = file.slice(r.start, r.end + 1);
    if (!viaServer) {
      try {
        await putDirect(init.upload_url, blob, r, init.video_size, type);
      } catch (e) {
        // TypeError = diblokir browser (CORS/jaringan). Pindah ke jalur server.
        if (!(e instanceof TypeError)) throw e;
        viaServer = true;
      }
    }
    if (viaServer) await putViaServer(init.publish_id, session, blob, r, init.video_size, type);
    onProgress(r.end + 1, init.video_size);
  }
  return { viaServer };
}
