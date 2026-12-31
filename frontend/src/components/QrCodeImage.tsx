import React, { useEffect, useState } from 'react';
import { LuImageOff as ImageOff, LuLoaderCircle as Loader2 } from 'react-icons/lu';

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
    <div className="relative size-44 bg-white p-2 rounded-xl mx-auto flex items-center justify-center shadow-md overflow-hidden">
      {isLoading && !hasError && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white text-neutral-tint p-3"
        >
          <Loader2 className="size-6 text-accent-emerald-strong animate-spin" />
          <span className="text-label font-medium text-center">{loadingText}</span>
        </div>
      )}
      {hasError ? (
        <div className="flex flex-col items-center justify-center gap-1.5 text-accent-rose p-3 text-center">
          <ImageOff className="size-6" />
          <span className="text-label font-medium">{errorText}</span>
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
