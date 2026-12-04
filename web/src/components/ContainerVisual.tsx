import React, { useId } from 'react';
import { CATEGORY_MAP } from '../constants';
import type { Category } from '../types';

interface ContainerVisualProps {
  category: Category;
  leftPct: number;
  locked: boolean;
  opened: boolean;
  urgency: 'urgent' | 'soon' | 'fresh' | 'chem';
}

interface ShapeSpec {
  width: number;
  height: number;
  bodyPath: string;
  detailPaths: string[];
  fillTop: number;
  fillBottom: number;
}

function getShape(cat: Category): ShapeSpec {
  switch (cat) {
    case 'nabial':
    case 'uht':
      // Milk / dairy gable-top carton
      return {
        width: 58,
        height: 82,
        bodyPath: 'M12 24 L29 8 L46 24 L46 76 Q46 79 43 79 L15 79 Q12 79 12 76 Z',
        detailPaths: ['M12 24 L46 24', 'M22 14 L36 14'],
        fillTop: 25,
        fillBottom: 79,
      };
    case 'napoje':
      // Tall bottle with neck & cap
      return {
        width: 54,
        height: 86,
        bodyPath: 'M21 7 L33 7 L33 17 L42 30 L42 79 Q42 82 39 82 L15 82 Q12 82 12 79 L12 30 L21 17 Z',
        detailPaths: ['M19 6 L35 6 L35 12 L19 12 Z', 'M14 44 L40 44'],
        fillTop: 26,
        fillBottom: 82,
      };
    case 'sery':
      // Cheese block / wedge
      return {
        width: 72,
        height: 58,
        bodyPath: 'M8 22 L44 10 L64 20 L64 52 Q64 55 61 55 L11 55 Q8 55 8 52 Z',
        detailPaths: ['M8 22 L64 20'],
        fillTop: 20,
        fillBottom: 55,
      };
    case 'jajka':
      // Egg carton
      return {
        width: 78,
        height: 54,
        bodyPath: 'M8 24 Q16 14 24 24 Q32 14 40 24 Q48 14 56 24 Q64 14 70 24 L68 48 Q68 51 64 51 L14 51 Q10 51 10 48 Z',
        detailPaths: ['M9 32 L69 32'],
        fillTop: 22,
        fillBottom: 51,
      };
    case 'mieso':
    case 'ryby':
    case 'wedliny':
      // Sealed butcher tray
      return {
        width: 76,
        height: 52,
        bodyPath: 'M6 18 Q6 14 12 14 L64 14 Q70 14 70 18 L66 46 Q65 49 61 49 L15 49 Q11 49 10 46 Z',
        detailPaths: ['M4 18 L72 18', 'M14 23 L32 23'],
        fillTop: 18,
        fillBottom: 49,
      };
    case 'warzywa':
    case 'owoce':
      // Open produce basket / bowl
      return {
        width: 72,
        height: 58,
        bodyPath: 'M8 22 L64 22 L58 52 Q57 55 53 55 L19 55 Q15 55 14 52 Z',
        detailPaths: ['M6 22 L66 22', 'M22 14 Q30 7 38 14', 'M36 14 Q45 8 52 16'],
        fillTop: 22,
        fillBottom: 55,
      };
    case 'pieczywo':
      // Loaf bag
      return {
        width: 74,
        height: 60,
        bodyPath: 'M10 26 Q10 11 37 11 Q64 11 64 26 L64 53 Q64 56 61 56 L13 56 Q10 56 10 53 Z',
        detailPaths: ['M22 22 L28 17', 'M34 22 L40 17', 'M46 22 L52 17'],
        fillTop: 14,
        fillBottom: 56,
      };
    case 'mrozonki':
      // Frost box
      return {
        width: 68,
        height: 60,
        bodyPath: 'M9 14 Q9 11 12 11 L56 11 Q59 11 59 14 L59 53 Q59 56 56 56 L12 56 Q9 56 9 53 Z',
        detailPaths: ['M9 21 L59 21', 'M34 30 L34 44', 'M27 37 L41 37'],
        fillTop: 14,
        fillBottom: 56,
      };
    case 'sosy':
      // Glass jar with lid
      return {
        width: 58,
        height: 70,
        bodyPath: 'M16 14 L42 14 L46 24 L46 63 Q46 66 43 66 L15 66 Q12 66 12 63 L12 24 Z',
        detailPaths: ['M14 9 L44 9 L44 16 L14 16 Z'],
        fillTop: 22,
        fillBottom: 66,
      };
    case 'gotowe':
      // Lidded food container / tupperware
      return {
        width: 74,
        height: 56,
        bodyPath: 'M9 18 L65 18 L61 50 Q60 53 56 53 L18 53 Q14 53 13 50 Z',
        detailPaths: ['M6 14 L68 14 L68 19 L6 19 Z'],
        fillTop: 19,
        fillBottom: 53,
      };
    case 'chemia':
      // Detergent / spray bottle
      return {
        width: 62,
        height: 78,
        bodyPath: 'M24 10 L36 10 L36 20 L48 28 L48 72 Q48 75 45 75 L15 75 Q12 75 12 72 L12 34 L24 20 Z',
        detailPaths: ['M22 8 L38 8 L38 14 L22 14 Z', 'M38 35 L43 35 L43 52 L38 52 Z'],
        fillTop: 26,
        fillBottom: 75,
      };
    case 'suche':
    case 'slodycze':
      // Standing pantry pouch
      return {
        width: 62,
        height: 72,
        bodyPath: 'M13 12 L49 12 L52 65 Q52 68 48 68 L14 68 Q10 68 10 65 Z',
        detailPaths: ['M12 19 L50 19'],
        fillTop: 20,
        fillBottom: 68,
      };
    default:
      // Generic clean container
      return {
        width: 64,
        height: 62,
        bodyPath: 'M10 15 Q10 12 13 12 L51 12 Q54 12 54 15 L54 55 Q54 58 51 58 L13 58 Q10 58 10 55 Z',
        detailPaths: ['M10 21 L54 21'],
        fillTop: 15,
        fillBottom: 58,
      };
  }
}

export const ContainerVisual: React.FC<ContainerVisualProps> = ({
  category,
  leftPct,
  locked,
  opened,
  urgency,
}) => {
  const clipId = useId();
  const shape = getShape(category);
  const catStyle = CATEGORY_MAP[category] ?? CATEGORY_MAP.inne;
  const clamped = Math.max(0, Math.min(100, leftPct));
  const fillHeight = ((shape.fillBottom - shape.fillTop) * clamped) / 100;
  const fillY = shape.fillBottom - fillHeight;

  const strokeColor =
    urgency === 'urgent'
      ? '#C93B2B'
      : locked
        ? '#112230'
        : catStyle.strokeColor;

  return (
    <svg
      width={shape.width}
      height={shape.height}
      viewBox={`0 0 ${shape.width} ${shape.height}`}
      className="container-svg"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={shape.bodyPath} />
        </clipPath>
      </defs>

      {/* Translucent empty container shell */}
      <path d={shape.bodyPath} fill="#FFFFFF" fillOpacity="0.92" />

      {/* Content fill level */}
      <g clipPath={`url(#${clipId})`}>
        <rect
          x="0"
          y={fillY}
          width={shape.width}
          height={fillHeight + 2}
          fill={catStyle.fillColor}
        />
        {clamped > 4 && clamped < 98 && (
          <line
            x1="0"
            y1={fillY}
            x2={shape.width}
            y2={fillY}
            stroke={catStyle.strokeColor}
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
        )}
        {/* Subtle vertical glass highlight */}
        <rect x="13" y="10" width="5" height={shape.height - 14} fill="#FFFFFF" fillOpacity="0.45" />
        {/* Locked hazard band */}
        {locked && (
          <rect
            x="0"
            y={shape.height - 16}
            width={shape.width}
            height="10"
            fill="#112230"
            fillOpacity="0.14"
          />
        )}
      </g>

      {/* Container outline & structural lines */}
      <path
        d={shape.bodyPath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={urgency === 'urgent' ? '2.1' : '1.7'}
        strokeLinejoin="round"
      />
      {shape.detailPaths.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke={strokeColor}
          strokeOpacity="0.55"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {/* Opened indicator tab at top-left */}
      {opened && (
        <circle cx={14} cy={12} r={4} fill="#0E7490" stroke="#FFFFFF" strokeWidth="1.6" />
      )}
    </svg>
  );
};
