// Unduh gambar di latar belakang setelah tampilan awal siap supaya scroll terasa instan.
// Ini hanya mengisi cache browser; daftar & versi gambar tetap dari polling API
// (URL gambar memakai &v=<xmin>, jadi gambar yang diubah/dihapus tidak memakai cache lama).

const seen = new Set<string>();
const queue: string[] = [];
let running = false;
let started = false;

function canPrefetch(): boolean {
  const c = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (c?.saveData) return false;
  if (c?.effectiveType && /(^|-)2g$/.test(c.effectiveType)) return false;
  return true;
}

function idle(cb: () => void) {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 2000 });
  else window.setTimeout(cb, 300);
}

async function worker() {
  while (queue.length) {
    const url = queue.shift()!;
    try {
      const res = await fetch(url);
      if (res.ok) await res.blob();
    } catch {
      // biarkan SmartImage menanganinya saat gambar itu benar-benar tampil
    }
  }
}

async function drain() {
  if (running) return;
  running = true;
  try {
    if (document.visibilityState !== 'visible') {
      await new Promise<void>((resolve) => {
        const onVis = () => {
          if (document.visibilityState === 'visible') {
            document.removeEventListener('visibilitychange', onVis);
            resolve();
          }
        };
        document.addEventListener('visibilitychange', onVis);
      });
    }
    if (!canPrefetch()) {
      queue.length = 0;
      return;
    }
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    running = false;
  }
}

export function prefetchImages(urls: Array<string | null | undefined>) {
  if (typeof window === 'undefined') return;
  let added = false;
  for (const u of urls) {
    if (!u || !u.startsWith('/api/media?')) continue;
    if (u.includes('c=video_url')) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    queue.push(u);
    added = true;
  }
  if (!added) return;
  if (!started) {
    started = true;
    // beri jeda agar gambar yang tampil di layar awal selesai dulu
    window.setTimeout(() => idle(drain), 2500);
  } else if (!running) {
    idle(drain);
  }
}
