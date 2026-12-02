import { useId } from 'react';

interface SparklineProps {
  points: number[];
  positive: boolean;
  width?: number;
  height?: number;
  className?: string;
}

export function Sparkline({
  points,
  positive,
  width = 88,
  height = 28,
  className,
}: SparklineProps) {
  const gradientId = useId();
  const safePoints = points.length >= 2 ? points : [1, 1];
  const min = Math.min(...safePoints);
  const max = Math.max(...safePoints);
  const range = max - min || 1;
  const padY = 3;
  const usableH = height - padY * 2;

  const coords = safePoints.map((value, idx) => {
    const x = (idx / (safePoints.length - 1)) * width;
    const y = padY + usableH - ((value - min) / range) * usableH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });

  const linePath = coords.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
  const areaPath = `${linePath} L${width} ${height} L0 ${height} Z`;
  const stroke = positive ? 'var(--up)' : 'var(--down)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
