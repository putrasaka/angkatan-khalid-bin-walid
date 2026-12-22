import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, RotateCw } from 'lucide-react';

interface SmartImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt: string;
  /** Muat segera + prioritas tinggi (hero/banner/lightbox). Default: lazy. */
  eager?: boolean;
  /** Override ukuran/posisi wrapper (mis. lightbox yang belum punya tinggi tetap). */
  wrapperClassName?: string;
}

type Status = 'loading' | 'loaded' | 'error';

export const SmartImage: React.FC<SmartImageProps> = ({
  src,
  alt,
  eager = false,
  wrapperClassName = '',
  className = '',
  onLoad,
  onError,
  ...rest
}) => {
  const [status, setStatus] = useState<Status>(src ? 'loading' : 'error');
  const [attempt, setAttempt] = useState(0);
  const autoRetried = useRef(false);
  const retryTimer = useRef<number | null>(null);

  useEffect(() => {
    autoRetried.current = false;
    setAttempt(0);
    setStatus(src ? 'loading' : 'error');
    return () => {
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    };
  }, [src]);

  const handleLoad: React.ReactEventHandler<HTMLImageElement> = (e) => {
    setStatus('loaded');
    onLoad?.(e);
  };

  const handleError: React.ReactEventHandler<HTMLImageElement> = (e) => {
    onError?.(e);
    // Satu kali coba ulang otomatis untuk sinyal yang putus-putus.
    if (src && !autoRetried.current) {
      autoRetried.current = true;
      retryTimer.current = window.setTimeout(() => setAttempt((n) => n + 1), 800);
    } else {
      setStatus('error');
    }
  };

  const retry = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!src) return;
    autoRetried.current = true;
    setStatus('loading');
    setAttempt((n) => n + 1);
  };

  return (
    <span className={`relative block w-full h-full ${wrapperClassName}`}>
      <img
        key={attempt}
        src={src}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={eager ? 'high' : undefined}
        onLoad={handleLoad}
        onError={handleError}
        className={`${className} ${status === 'loaded' ? 'smart-img-loaded' : 'opacity-0'}`}
        {...rest}
      />

      {status === 'loading' && (
        <span
          aria-hidden="true"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-[#4B4038]/20 smart-img-shimmer pointer-events-none"
        >
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#9A8678]">
            Memuat foto…
          </span>
        </span>
      )}

      {status === 'error' && (
        <span className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[#202940]/80 p-2 text-center">
          <ImageOff className="w-5 h-5 text-[#9A8678]" />
          <span className="text-[10px] leading-tight text-[#9A8678]">Foto gagal dimuat</span>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#4B4038] text-[#CAAA98] text-[10px] font-semibold hover:bg-[#CAAA98] hover:text-[#202940] transition-colors cursor-pointer"
          >
            <RotateCw className="w-3 h-3" />
            Coba lagi
          </button>
        </span>
      )}
    </span>
  );
};
