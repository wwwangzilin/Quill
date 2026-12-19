/**
 * 题跋：水墨主题下，空状态（还没有文档）的画面右侧竖排题的一句古诗。
 * 全部是唐宋的名句，原作者早已过了版权期；挑的都是跟写字、落笔、从容有关的。
 */

export interface Colophon {
  text: string
  by: string
}

export const COLOPHONS: Colophon[] = [
  { text: '文章本天成，妙手偶得之。', by: '陆游' },
  { text: '纸上得来终觉浅，绝知此事要躬行。', by: '陆游' },
  { text: '吟安一个字，捻断数茎须。', by: '卢延让' },
  { text: '行到水穷处，坐看云起时。', by: '王维' },
  { text: '笔落惊风雨，诗成泣鬼神。', by: '杜甫' },
  { text: '语不惊人死不休。', by: '杜甫' },
  { text: '山重水复疑无路，柳暗花明又一村。', by: '陆游' },
  { text: '落霞与孤鹜齐飞，秋水共长天一色。', by: '王勃' },
]

/** 随机挑一条；rand 可注入，测试里传固定值 */
export function pickColophon(rand: () => number = Math.random): Colophon {
  const i = Math.min(COLOPHONS.length - 1, Math.floor(rand() * COLOPHONS.length))
  return COLOPHONS[i]
}
