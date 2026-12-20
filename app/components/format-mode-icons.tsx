"use client";

import type { ReactNode } from "react";

type IconProps = { size?: number; className?: string };
type Fit = { x: number; y: number; w: number; h: number };

function Svg({ size = 40, className, children, fit }: IconProps & { children: ReactNode; fit?: Fit }) {
  let body = children;
  if (fit) {
    const inset = 0.9;
    const target = 24 - inset * 2;
    const scale = Math.min(target / fit.w, target / fit.h);
    const cx = fit.x + fit.w / 2;
    const cy = fit.y + fit.h / 2;
    body = (
      <g
        transform={`translate(12 12) scale(${scale.toFixed(3)}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})`}
        strokeWidth={1.8 / scale}
      >
        {children}
      </g>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {body}
    </svg>
  );
}

function IconIndividual(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.2, y: 3.2, w: 17.6, h: 17.6 }}>
      <circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <path d="M14.8 6.4A7 7 0 0 1 18.2 10" />
      <path d="M17.6 14.8A7 7 0 0 1 14 18.2" />
      <path d="M9.2 17.6A7 7 0 0 1 5.8 14" />
      <path d="M6.4 9.2A7 7 0 0 1 10 5.8" />
    </Svg>
  );
}

function IconFixedPair(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 5.2, y: 5.2, w: 13.6, h: 13.4 }}>
      <circle cx="8" cy="8" r="2.4" />
      <circle cx="16" cy="8" r="2.4" />
      <path d="M8 10.4v2.2h8V10.4" />
      <path d="M7 16.5h10" />
      <path d="M15.2 14.8 17 16.5 15.2 18.2" />
    </Svg>
  );
}

function IconAbMatch(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 4.2, y: 4.6, w: 15.2, h: 14.8 }}>
      <circle cx="8" cy="8" r="3" />
      <circle cx="16.5" cy="10" r="2" />
      <path d="M4.5 19c.4-3 2-4.6 3.5-4.6S11.1 16 11.5 19" />
      <path d="M14 19c.3-2.2 1.4-3.3 2.5-3.3S18.7 16.8 19 19" />
    </Svg>
  );
}

function IconFixedChallenge(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 4.2, y: 5.6, w: 15.6, h: 10.8 }}>
      <circle cx="6.5" cy="8" r="2" />
      <circle cx="10.5" cy="8" r="2" />
      <circle cx="13.5" cy="8" r="2" />
      <circle cx="17.5" cy="8" r="2" />
      <path d="M5 16h5" />
      <path d="M14 16h5" />
      <path d="M11 16h2" />
    </Svg>
  );
}

function IconMatchChallenge(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 4.6, y: 4.6, w: 14.8, h: 14.8 }}>
      <circle cx="7" cy="7" r="2" />
      <circle cx="17" cy="7" r="2" />
      <path d="M9 8.5 12 12 15 8.5" />
      <circle cx="7" cy="17" r="2" />
      <circle cx="17" cy="17" r="2" />
      <path d="M9 15.5 12 12 15 15.5" />
    </Svg>
  );
}

function IconKnockout(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.6, y: 5.6, w: 16.8, h: 12.8 }}>
      <path d="M4 6h5v4H4z" />
      <path d="M4 14h5v4H4z" />
      <path d="M9 8h4v8H9" />
      <path d="M13 12h4" />
      <path d="M17 10h3v4h-3z" />
    </Svg>
  );
}

function IconSinglesRr(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 7.6, y: 4.2, w: 12.4, h: 15.2 }}>
      <circle cx="12" cy="7" r="2.4" />
      <path d="M8 19c.5-3.4 2.2-5 4-5s3.5 1.6 4 5" />
      <path d="M18.5 8.5A7 7 0 0 1 18 16" />
      <path d="M16.6 14.6 18 16.2 19.6 14.8" />
    </Svg>
  );
}

function IconSinglesChallenge(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 4.6, y: 4.2, w: 16, h: 15.2 }}>
      <circle cx="9" cy="7" r="2.4" />
      <path d="M5 19c.5-3.4 2.2-5 4-5s3.5 1.6 4 5" />
      <path d="M15 12h5" />
      <path d="M18.2 10.2 20.2 12 18.2 13.8" />
    </Svg>
  );
}

function IconSinglesKnockout(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.5, y: 5, w: 16.7, h: 14 }}>
      <circle cx="5.5" cy="7" r="1.6" />
      <circle cx="5.5" cy="17" r="1.6" />
      <path d="M7.2 7h4v10h-4" />
      <path d="M11.2 12h4" />
      <circle cx="18" cy="12" r="1.8" />
    </Svg>
  );
}

function IconTeamPosition(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.9, y: 4.9, w: 16.2, h: 14.2 }}>
      <circle cx="6" cy="7" r="1.7" />
      <circle cx="6" cy="12" r="1.7" />
      <circle cx="6" cy="17" r="1.7" />
      <circle cx="18" cy="7" r="1.7" />
      <circle cx="18" cy="12" r="1.7" />
      <circle cx="18" cy="17" r="1.7" />
      <path d="M8.2 7h7.6M8.2 12h7.6M8.2 17h7.6" />
    </Svg>
  );
}

function IconTeamRotate(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 5.8, y: 5.8, w: 12.4, h: 12.2 }}>
      <circle cx="8" cy="8" r="1.8" />
      <circle cx="12" cy="8" r="1.8" />
      <circle cx="16" cy="8" r="1.8" />
      <path d="M7 16h10" />
      <path d="M15.2 14.4 17 16 15.2 17.6" />
      <path d="M8.8 17.6 7 16 8.8 14.4" />
    </Svg>
  );
}

function IconTeamFixed(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.9, y: 5.9, w: 16.2, h: 11.5 }}>
      <circle cx="6" cy="8" r="1.7" />
      <circle cx="10" cy="8" r="1.7" />
      <path d="M6 9.8v2h4V9.8" />
      <circle cx="14" cy="8" r="1.7" />
      <circle cx="18" cy="8" r="1.7" />
      <path d="M14 9.8v2h4V9.8" />
      <path d="M5 17h14" />
    </Svg>
  );
}

function IconTeamClassic(props: IconProps) {
  return (
    <Svg {...props} fit={{ x: 3.1, y: 5.6, w: 17.8, h: 12.8 }}>
      <rect x="3.5" y="6" width="7" height="12" rx="1.2" />
      <rect x="13.5" y="6" width="7" height="12" rx="1.2" />
      <path d="M10.5 10h3M10.5 14h3" />
    </Svg>
  );
}

const FORMAT_MODE_ICONS: Record<string, (props: IconProps) => ReactNode> = {
  individual: IconIndividual,
  individual_b: IconIndividual,
  fixed_pair: IconFixedPair,
  ab_match: IconAbMatch,
  fixed_challenge: IconFixedChallenge,
  match_challenge: IconMatchChallenge,
  knockout: IconKnockout,
  singles_rr: IconSinglesRr,
  singles_challenge: IconSinglesChallenge,
  singles_knockout: IconSinglesKnockout,
  team_position: IconTeamPosition,
  team_rotate: IconTeamRotate,
  team_fixed: IconTeamFixed,
  team_classic: IconTeamClassic,
};

export function FormatModeIcon({ modeId, size = 40, className }: IconProps & { modeId: string }) {
  const Icon = FORMAT_MODE_ICONS[modeId] ?? IconIndividual;
  return <Icon size={size} className={className} />;
}
