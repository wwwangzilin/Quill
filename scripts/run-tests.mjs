// 测试入口：自动发现根目录下所有 test-*.mjs 并并行运行。
//
// 比起 package.json 里手写一长串 `a && b && c`：
//   · 新增 test-*.mjs 不用再记得往脚本里登记，也就不会出现「写了没人跑」；
//   · 某一项挂了不会让后面的全都不跑，最后一次性汇总所有失败；
//   · 并行跑，整体更快。
// 用法：pnpm test            全部
//       pnpm test mindmap    只跑文件名含 mindmap 的
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const filter = process.argv[2]
const files = readdirSync(root)
  .filter((f) => /^test-.*\.mjs$/.test(f))
  .filter((f) => !filter || f.includes(filter))
  .sort()

if (!files.length) {
  console.error(filter ? `没有匹配 "${filter}" 的测试` : '没有找到任何 test-*.mjs')
  process.exit(1)
}

const limit = Math.max(2, Math.min(8, os.cpus().length))
const results = []
let next = 0

function runOne(file) {
  return new Promise((done) => {
    const t0 = Date.now()
    const child = spawn(process.execPath, [file], { cwd: root })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => {
      const ms = Date.now() - t0
      results.push({ file, code, ms, out })
      console.log(`${code === 0 ? '✓' : '✗'} ${file} (${ms}ms)`)
      done()
    })
  })
}

async function worker() {
  while (next < files.length) await runOne(files[next++])
}

await Promise.all(Array.from({ length: Math.min(limit, files.length) }, worker))

const failed = results.filter((r) => r.code !== 0)
for (const r of failed) {
  console.log(`\n──── ${r.file} 失败（退出码 ${r.code}）────\n${r.out.trim()}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过` + (failed.length ? `，${failed.length} 失败` : ''))
process.exit(failed.length ? 1 : 0)
