import React, { useId } from 'react';

interface KodaDBLogoProps {
  size?: number;
  variant?: 'icon' | 'badge' | 'full' | 'compact';
  animated?: boolean;
  className?: string;
  showSubtitle?: boolean;
  bgCutoutColor?: string;
}

/**
 * KodaDBLogo - Koda DB geometric 3-tier database cylinder with </> code accent & wordmark
 */
export const KodaDBLogo: React.FC<KodaDBLogoProps> = ({
  size = 24,
  variant = 'icon',
  animated = false,
  className = '',
  showSubtitle = false,
  bgCutoutColor: _bgCutoutColor = '#0A0F1D',
}) => {
  const rawId = useId();
  const uid = `kodadb-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const bgGradId = `${uid}-bg`;
  const borderGradId = `${uid}-border`;
  const markGradId = `${uid}-mark`;
  const cutoutMaskId = `${uid}-cutout`;

  const showBadge = variant === 'badge' || variant === 'full' || variant === 'compact';

  const renderLogoMark = (strokePaint: string) => (
    <g>
      <defs>
        <mask id={cutoutMaskId}>
          <rect x="0" y="0" width="1024" height="1024" fill="#ffffff" />
          <rect x="448" y="544" width="440" height="316" rx="64" fill="#000000" />
        </mask>
      </defs>

      {/* 3-Tier Geometric Database Cylinder */}
      <g
        mask={`url(#${cutoutMaskId})`}
        stroke={strokePaint}
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <ellipse cx="468" cy="296" rx="228" ry="80" />
        <path d="M 240 296 L 240 698 C 240 742 342 778 468 778 C 594 778 696 742 696 698 L 696 296" />
        <path d="M 240 430 C 240 474 342 510 468 510 C 594 510 696 474 696 430" />
        <path d="M 240 564 C 240 608 342 644 468 644 C 594 644 696 608 696 564" />
      </g>

      {/* </> Code Brackets Accent */}
      <g
        stroke="#10B981"
        strokeWidth="50"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M 556 644 L 478 708 L 556 772" />
        <path d="M 768 644 L 846 708 L 768 772" />
        <line x1="696" y1="620" x2="628" y2="796" />
      </g>
    </g>
  );

  const iconSvg = showBadge ? (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 transition-transform duration-200 hover:scale-105 ${animated ? 'animate-pulse' : ''}`}
    >
      <defs>
        <linearGradient id={bgGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0F172A" />
          <stop offset="100%" stopColor="#0A0F1D" />
        </linearGradient>
        <linearGradient id={borderGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.55" />
          <stop offset="50%" stopColor="#10B981" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.4" />
        </linearGradient>
        <linearGradient
          id={markGradId}
          gradientUnits="userSpaceOnUse"
          x1="200"
          y1="180"
          x2="824"
          y2="844"
        >
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="55%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>

      {/* Squircle Base Frame (#0A0F1D) */}
      <rect x="32" y="32" width="960" height="960" rx="228" fill={`url(#${bgGradId})`} />
      <rect
        x="40"
        y="40"
        width="944"
        height="944"
        rx="220"
        stroke={`url(#${borderGradId})`}
        strokeWidth="14"
        fill="none"
      />

      {renderLogoMark(`url(#${markGradId})`)}
    </svg>
  ) : (
    <svg
      width={size}
      height={size}
      viewBox="160 160 740 700"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 text-[#10B981] transition-transform duration-200 hover:scale-105 ${animated ? 'animate-pulse' : ''}`}
    >
      {renderLogoMark('currentColor')}
    </svg>
  );

  if (variant === 'icon' || variant === 'badge') {
    return <div className={`inline-flex items-center justify-center ${className}`}>{iconSvg}</div>;
  }

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      {iconSvg}
      <div className="flex flex-col">
        <div className="flex items-center gap-1 tracking-tight leading-none">
          <span className="font-semibold text-white text-base">
            Koda
          </span>
          <span className="font-bold text-[#10B981] text-base">
            DB
          </span>
        </div>
        {showSubtitle && (
          <span className="text-[9px] font-semibold text-[var(--koda-text-muted)] tracking-widest uppercase mt-0.5">
            Database Studio
          </span>
        )}
      </div>
    </div>
  );
};

export default KodaDBLogo;
