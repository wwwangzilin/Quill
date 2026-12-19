/**
 * 写作目标的进度环（底栏用）。
 * 阅读目标那个环是另一个组件（ui/GoalRing.tsx），别混：一个按字数、一个按分钟。：比一条 3px 的细线更看得清，也有地方放「达成」的动效。
 * 画法：两个同心圆，进度圆用 pathLength=100 把周长归一化，所以 dasharray 直接写百分比。
 * 达成（done）时挂 .done，样式里有一圈光向外扩散（styles/36-texture.css）。
 * 水墨主题（styles/45-theme-ink.css）把它画成一笔未合拢的墨圈（enso），达成时圈中盖一枚朱砂小印：
 * 所以这里多渲染了一个只在水墨下才显示的 .goal-seal，和一段只在水墨下才被引用的毛边滤镜。
 */
export default function GoalProgressRing({ ratio, done }: { ratio: number; done: boolean }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100
  return (
    <svg className={'goal-ring' + (done ? ' done' : '')} width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
      <defs>
        {/* 墨圈的毛边：和导图连线同一个路数，力度小一些（环只有 18px） */}
        <filter id="goal-ink-rough" filterUnits="userSpaceOnUse" x="-3" y="-3" width="26" height="26">
          <feTurbulence type="fractalNoise" baseFrequency="0.16" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" />
        </filter>
      </defs>
      <circle className="goal-track" cx="10" cy="10" r="7.5" fill="none" strokeWidth="2.6" />
      <circle
        className="goal-fill"
        cx="10"
        cy="10"
        r="7.5"
        fill="none"
        strokeWidth="2.6"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${pct} 100`}
        transform="rotate(-90 10 10)"
      />
      {done && <rect className="goal-seal" x="7.2" y="7.2" width="5.6" height="5.6" rx="0.9" />}
      {done && <path className="goal-tick" d="M6.6 10.2l2.4 2.4 4.4-4.9" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  )
}
