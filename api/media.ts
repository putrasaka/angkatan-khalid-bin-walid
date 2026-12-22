import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { verifyMediaSignature } from '../server/media-sign.js';

// GET /api/media?t=<tabel>&id=<id>&c=<kolom>
// Menyajikan blob base64 dari database sebagai file gambar/video asli.
// Tabel & kolom dibatasi whitelist supaya nama kolom tidak bisa diinjeksi.
// Video hanya bisa diambil lewat URL bertanda tangan yang berumur pendek.
// Kalau DB utama gagal, baca dari DB mirror (DATABASE_URL_FALLBACK).
const COLUMNS: Record<string, string[]> = {
  students: ['photo', 'photo_large', 'photo_sd', 'photo_smp'],
  moments: ['image'],
  graduation_info: ['main_banner'],
  graduation_gallery: ['image'],
  video_moments: ['video_url', 'poster_url'],
};

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

async function fetchValue(connectionString: string, t: string, c: string, id: string) {
  const sql = neon(connectionString);
  const rows = await sql.query(`select ${c} as v from ${t} where id::text = $1 limit 1`, [id]);
  return (rows[0] as { v?: string } | undefined)?.v;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const t = String(req.query.t ?? '');
  const id = String(req.query.id ?? '');
  const c = String(req.query.c ?? '');

  if (!COLUMNS[t] || !COLUMNS[t].includes(c) || !id) {
    return res.status(400).json({ error: 'Parameter media tidak valid' });
  }

  const connectionString = process.env.DATABASE_URL;
  const secret = process.env.VISITOR_TOKEN_SECRET;
  if (!connectionString || !secret) {
    return res.status(500).json({ error: 'Server belum dikonfigurasi' });
  }

  const isVideo = t === 'video_moments' && c === 'video_url';
  if (isVideo) {
    const exp = String(req.query.exp ?? '');
    const sig = String(req.query.sig ?? '');
    if (!verifyMediaSignature({ t, id, c, exp, sig }, secret)) {
      return res.status(403).json({ error: 'Tautan media tidak valid' });
    }
  }

  let value: string | undefined;
  let source = 'primary';
  try {
    value = await fetchValue(connectionString, t, c, id);
  } catch (primaryErr) {
    const fallback = process.env.DATABASE_URL_FALLBACK;
    if (!fallback) {
      console.error('[api/media]', primaryErr);
      return res.status(500).json({ error: 'Gagal memuat media' });
    }
    try {
      value = await fetchValue(fallback, t, c, id);
      source = 'mirror';
    } catch (fallbackErr) {
      console.error('[api/media] primary:', primaryErr);
      console.error('[api/media] fallback:', fallbackErr);
      return res.status(500).json({ error: 'Gagal memuat media' });
    }
  }

  try {
    if (typeof value !== 'string') {
      return res.status(404).end();
    }

    res.setHeader('X-Data-Source', source);

    const match = value.match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/);
    if (!match) {
      // Nilai sudah berupa URL biasa (mis. Unsplash) — arahkan saja.
      // Hanya http(s), supaya tidak bisa dipakai redirect ke skema lain.
      if (!/^https?:\/\//i.test(value)) {
        return res.status(404).end();
      }
      return res.redirect(307, value);
    }

    const mime = match[1].toLowerCase();
    if (!ALLOWED_MIME.has(mime)) {
      return res.status(415).json({ error: 'Tipe media tidak didukung' });
    }

    const body = match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]));

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', isVideo ? 'private, no-store' : 'public, max-age=31536000, s-maxage=2592000, stale-while-revalidate=86400, immutable');

    // Video butuh dukungan Range agar bisa di-seek (Safari menolak tanpa ini).
    const range = req.headers.range;
    if (range) {
      const rm = /bytes=(\d*)-(\d*)/.exec(range);
      if (rm) {
        const size = body.length;
        let start = rm[1] ? Number(rm[1]) : 0;
        let end = rm[2] ? Number(rm[2]) : size - 1;
        if (!rm[1] && rm[2]) {
          start = Math.max(size - Number(rm[2]), 0);
          end = size - 1;
        }
        end = Math.min(end, size - 1);
        if (start > end || start >= size) {
          res.setHeader('Content-Range', `bytes */${size}`);
          return res.status(416).end();
        }
        const chunk = body.subarray(start, end + 1);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.setHeader('Content-Length', String(chunk.length));
        return res.status(206).send(chunk);
      }
    }

    res.setHeader('Content-Length', String(body.length));
    return res.status(200).send(body);
  } catch (err) {
    console.error('[api/media]', err);
    return res.status(500).json({ error: 'Gagal memuat media' });
  }
}
