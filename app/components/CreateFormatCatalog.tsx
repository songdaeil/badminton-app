"use client";

type Props = {
  disabled?: boolean;
  onStartCourt: () => void;
  onStartPaste: () => void;
  onStartSignup: () => void;
};

function IconCourt() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 5v14" />
      <path d="M3 12h18" />
    </svg>
  );
}

function IconPaste() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="8" y="4" width="12" height="16" rx="2" />
      <path d="M8 8H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h8" />
      <path d="M12 9h4" />
      <path d="M12 13h4" />
    </svg>
  );
}

function IconSignup() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19a6 6 0 0 1 12 0" />
      <path d="M16 11h5" />
      <path d="M18.5 8.5v5" />
    </svg>
  );
}

export function CreateFormatCatalog({
  disabled,
  onStartCourt,
  onStartPaste,
  onStartSignup,
}: Props) {
  return (
    <div className="space-y-3 px-1 pb-2">
      <div className="rounded-3xl bg-white px-4 py-4 border border-[#e8eef6]">
        <p className="text-xl font-semibold text-[#1d1d1f]">다인 순환전</p>
        <p className="mt-1 text-base text-slate-600 leading-snug">
          4명부터 12명까지, 파트너와 상대를 바꿔 가며 칩니다.
        </p>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartCourt}
        className="w-full min-h-16 rounded-3xl px-4 py-4 text-left bg-[#0071e3] text-white btn-tap disabled:opacity-60"
      >
        <span className="flex items-start gap-3">
          <IconCourt />
          <span>
            <p className="text-xl font-semibold">코트에서 바로 시작</p>
            <p className="mt-1 text-base text-white/90">내가 들어가고, 친구를 넣은 뒤 대진을 만듭니다.</p>
          </span>
        </span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartPaste}
        className="w-full min-h-16 rounded-3xl px-4 py-4 text-left bg-white border-2 border-[#0071e3] text-[#0071e3] btn-tap disabled:opacity-60"
      >
        <span className="flex items-start gap-3">
          <IconPaste />
          <span>
            <p className="text-xl font-semibold">명단 붙여 넣기</p>
            <p className="mt-1 text-base text-slate-600">단톡 이름을 붙여 넣어 바로 모읍니다.</p>
          </span>
        </span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartSignup}
        className="w-full min-h-16 rounded-3xl px-4 py-4 text-left bg-white border-2 border-[#0071e3] text-[#0071e3] btn-tap disabled:opacity-60"
      >
        <span className="flex items-start gap-3">
          <IconSignup />
          <span>
            <p className="text-xl font-semibold">신청 받아 모으기</p>
            <p className="mt-1 text-base text-slate-600">빈 자리를 열고, 사람들이 눌러 참가합니다.</p>
          </span>
        </span>
      </button>

      <p className="px-1 text-base text-slate-500">다른 경기 방식은 준비 중입니다.</p>
    </div>
  );
}
