import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { signMediaUrl } from '../server/media-sign.js';

// GET /api/k7f2q9x4 — metadata publik. Nama endpoint sengaja acak.
// Kolom gambar/video yang masih berupa data URI diganti URL /api/media supaya
// response tetap jauh di bawah limit 4.5 MB Vercel. URL video ditandatangani
// dan berumur pendek; data pribadi (alamat, tanggal lahir) tidak dikirim.
// Kalau DB utama gagal (mis. kuota habis), baca dari DB mirror (DATABASE_URL_FALLBACK).

function mediaRef(t: string, id: string, c: string, value: unknown, secret: string, version: string) {
  return value === ''
    ? `${signMediaUrl(t, id, c, secret)}&v=${encodeURIComponent(version)}`
    : value;
}

async function fetchAll(connectionString: string, secret: string) {
  const sql = neon(connectionString);

  const [students, moments, graduationInfo, graduates, gallery, videoRows] = await Promise.all([
    sql`select id, name, nickname, role,
          case when photo like 'data:%' then '/api/media?t=students&id=' || id || '&c=photo&v=' || xmin::text else photo end as photo,
          case when photo_large like 'data:%' then '/api/media?t=students&id=' || id || '&c=photo_large&v=' || xmin::text else photo_large end as photo_large,
          case when photo_sd like 'data:%' then '/api/media?t=students&id=' || id || '&c=photo_sd&v=' || xmin::text else photo_sd end as photo_sd,
          case when photo_smp like 'data:%' then '/api/media?t=students&id=' || id || '&c=photo_smp&v=' || xmin::text else photo_smp end as photo_smp,
          previous_school, current_school, hobby, dream, message, impression, instagram, created_at
        from students order by created_at asc`,
    sql`select id, title,
          case when image like 'data:%' then '/api/media?t=moments&id=' || id || '&c=image&v=' || xmin::text else image end as image,
          date, tag, story, created_at
        from moments order by created_at asc`,
    sql`select id,
          case when main_banner like 'data:%' then '/api/media?t=graduation_info&id=' || id || '&c=main_banner&v=' || xmin::text else main_banner end as main_banner,
          title, cohort_name, date, location, description
        from graduation_info where id = 1 limit 1`,
    sql`select name from graduates order by position asc`,
    sql`select id,
          case when image like 'data:%' then '/api/media?t=graduation_gallery&id=' || id || '&c=image&v=' || xmin::text else image end as image,
          caption, created_at
        from graduation_gallery order by created_at asc`,
    sql`select id, title, description,
          case when video_url like 'data:%' then '' else video_url end as video_url,
          case when poster_url like 'data:%' then '' else poster_url end as poster_url,
          duration, date, created_at, xmin::text as _v
        from video_moments order by created_at asc`,
  ]);

  const videos = (videoRows as any[]).map((row) => {
    const { _v, ...rest } = row;
    return {
      ...rest,
      video_url: mediaRef('video_moments', String(row.id), 'video_url', row.video_url, secret, _v),
      poster_url: mediaRef('video_moments', String(row.id), 'poster_url', row.poster_url, secret, _v),
    };
  });

  return {
    students,
    moments,
    graduationInfo: graduationInfo[0] ?? null,
    graduates: graduates.map((row: { name: string }) => row.name),
    gallery,
    videos,
  };
}

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  // Admin (domain terpisah) memverifikasi data publik lewat endpoint ini.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'X-Data-Source');

  const connectionString = process.env.DATABASE_URL;
  const secret = process.env.VISITOR_TOKEN_SECRET;
  if (!connectionString || !secret) {
    return res.status(500).json({ error: 'Server belum dikonfigurasi' });
  }

  let data: Awaited<ReturnType<typeof fetchAll>>;
  let source = 'primary';
  try {
    data = await fetchAll(connectionString, secret);
  } catch (primaryErr) {
    const fallback = process.env.DATABASE_URL_FALLBACK;
    if (!fallback) {
      console.error('[api/data]', primaryErr);
      return res.status(500).json({ error: 'Gagal memuat data dari database' });
    }
    try {
      data = await fetchAll(fallback, secret);
      source = 'mirror';
    } catch (fallbackErr) {
      console.error('[api/data] primary:', primaryErr);
      console.error('[api/data] fallback:', fallbackErr);
      return res.status(500).json({ error: 'Gagal memuat data dari database' });
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Data-Source', source);
  return res.status(200).json(data);
}
