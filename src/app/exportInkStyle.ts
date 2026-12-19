/**
 * 「水墨」版单文件 HTML 的样式：宣纸暖白底 + 宋体 + 朱砂；读者系统是深色时自动换成墨夜。
 *
 * 为什么单独一个文件：远山 SVG 内联进去很长，放在 exportUtils 里会把那里淹没。
 * 单文件不能带 6 MB 的字体，所以宋体走「读者本机有什么用什么」：苹果宋体 / 思源宋体 / 宋体。
 * 配色与应用里的水墨主题同值（styles/45-theme-ink.css），改那边时这里一起改。
 */

const hills = (fill: string, a: [string, string, string]): string =>
  `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320' preserveAspectRatio='none'><defs><filter id='b' x='-5%25' y='-5%25' width='110%25' height='110%25'><feGaussianBlur stdDeviation='5'/></filter></defs><g filter='url(%23b)'><path d='M0 236 C90 190 150 150 230 170 C300 188 340 120 430 112 C520 104 560 170 650 176 C740 182 790 118 880 126 C970 134 1040 190 1120 178 C1160 172 1185 164 1200 160 L1200 320 L0 320Z' fill='${fill}' fill-opacity='${a[0]}'/><path d='M0 270 C110 236 180 214 270 232 C360 250 420 196 520 200 C620 204 680 252 780 248 C880 244 940 200 1040 212 C1110 220 1160 238 1200 232 L1200 320 L0 320Z' fill='${fill}' fill-opacity='${a[1]}'/><path d='M0 300 C140 282 240 270 360 282 C480 294 560 270 690 276 C820 282 900 298 1020 290 C1100 285 1160 280 1200 284 L1200 320 L0 320Z' fill='${fill}' fill-opacity='${a[2]}'/></g></svg>")`

export const INK_CSS = `
  :root { color-scheme: light dark; --paper: #f1ece0; --ink: #1b1915; --ink2: #46413a; --ink3: #6a645a;
          --line: rgba(52,44,34,.22); --seal: #a8372b; --seal-text: #fbf6ec; --code: rgba(46,38,26,.07);
          --hills: ${hills('%232b2a28', ['0.07', '0.085', '0.1'])}; }
  /* 背景放在 html 上：放 body 上的话，远山只会铺在 720px 的正文宽度里，两侧出现硬边 */
  html { background: var(--hills) bottom / 100% min(34vh, 300px) no-repeat fixed, var(--paper); }
  body { margin: 0 auto; max-width: 720px; min-height: 100vh; box-sizing: border-box; padding: 64px 28px 140px;
         color: var(--ink); font-size: 17px; line-height: 1.95;
         font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Noto Serif CJK SC", SimSun, serif; }
  h1, h2, h3 { line-height: 1.4; letter-spacing: .06em; font-weight: 700; }
  h1 { font-size: 1.9em; margin: 1.4em 0 .7em; padding-bottom: .35em; border-bottom: 1px solid var(--line); }
  h1::before { content: ""; display: inline-block; width: .42em; height: .42em; margin-right: .5em;
               background: var(--seal); vertical-align: .08em; transform: rotate(-4deg); }
  h2 { font-size: 1.4em; margin: 1.6em 0 .5em; }
  h3 { font-size: 1.15em; }
  a { color: var(--seal); text-underline-offset: .2em; }
  ::selection { background: rgba(168,55,43,.22); }
  code { background: var(--code); padding: .15em .4em; border-radius: 2px; font-size: .88em; }
  pre { background: var(--code); padding: 14px 16px; border-radius: 5px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  blockquote { margin: 1.2em 0; padding: .1em 1.1em; border-left: 3px solid var(--seal); color: var(--ink2); }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid var(--line); padding: 8px 12px; text-align: left; }
  img, video { max-width: 100%; border-radius: 3px; }
  hr { border: 0; height: 2px; margin: 2.4em 0; opacity: .55;
       background: linear-gradient(90deg, transparent, var(--ink3) 18%, var(--ink2) 50%, var(--ink3) 82%, transparent); }
  .ink-seal { margin: 3.5em 0 0; text-align: right; }
  .ink-seal span { display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: 3px;
                   transform: rotate(-5deg); background: var(--seal); color: var(--seal-text);
                   font-size: 20px; font-weight: 700; line-height: 1; }
  @media (prefers-color-scheme: dark) {
    :root { --paper: #121110; --ink: #ebe5d6; --ink2: #bdb6a6; --ink3: #8f897b; --line: rgba(236,228,210,.22);
            --seal: #d9695a; --seal-text: #1d0e0a; --code: rgba(0,0,0,.3);
            --hills: ${hills('%23e8dfc8', ['0.035', '0.05', '0.065'])}; }
  }
`

/** 文末落款：一枚朱砂小印。aria-hidden：纯装饰，读屏不念 */
export const INK_SEAL_HTML = '<footer class="ink-seal" aria-hidden="true"><span>书</span></footer>'
