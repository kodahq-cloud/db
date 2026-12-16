import React, { useEffect, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';

export interface QrCodeImageProps {
  qrString: string;
  alt?: string;
  loadingText?: string;
  errorText?: string;
}

export const QrCodeImage: React.FC<QrCodeImageProps> = ({
  qrString,
  alt = 'QRIS Code',
  loadingText = 'Memuat QR Code...',
  errorText = 'Gagal memuat QR Code',
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setIsLoading(true);
    setHasError(false);
  }, [qrString]);

  const src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrString)}`;

  return (
    <div className="relative w-44 h-44 bg-white p-2 rounded-xl mx-auto flex items-center justify-center shadow-md overflow-hidden">
      {isLoading && !hasError && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white text-slate-600 p-3"
        >
          <Loader2 className="h-6 w-6 text-emerald-600 animate-spin" />
          <span className="text-[11px] font-medium text-center">{loadingText}</span>
        </div>
      )}
      {hasError ? (
        <div className="flex flex-col items-center justify-center gap-1.5 text-rose-500 p-3 text-center">
          <ImageOff className="h-6 w-6" />
          <span className="text-[11px] font-medium">{errorText}</span>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          onLoad={() => setIsLoading(false)}
          onError={() => {
            setIsLoading(false);
            setHasError(true);
          }}
          className={`w-full h-full object-contain transition-opacity duration-200 ${
            isLoading ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
    </div>
  );
};

export default QrCodeImage;
