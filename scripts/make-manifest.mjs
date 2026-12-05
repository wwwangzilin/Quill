/**
 * 生成自动更新清单 latest.json（多平台合并版）。
 *
 * 用法：node scripts/make-manifest.mjs <版本号> <tag> <owner/repo> <说明文件> <产物目录> <输出文件>
 *
 * 各平台的构建 job 互相独立、可能有的失败，所以这里不假设每个平台都在：
 * 只给「安装包和 .sig 都存在」的平台写条目，缺哪个平台就少哪个，
 * 该平台的用户收不到更新提示，但不会影响其他平台。
 *
 * 产物命名（由 release.yml 统一改成英文名，GitHub 会吞掉非 ASCII 文件名）：
 *   Quill_<ver>_x64-setup.exe           -> windows-x86_64
 *   Quill_<ver>_aarch64.app.tar.gz      -> darwin-aarch64
 *   Quill_<ver>_x64.app.tar.gz          -> darwin-x86_64
 *   Quill_<ver>_amd64.AppImage          -> linux-x86_64
 * 每个都要有同名的 .sig。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [version, tag, repo, notesFile, dir, outFile] = process.argv.slice(2)
if (!version || !tag || !repo || !notesFile || !dir || !outFile) {
  console.error('用法：node scripts/make-manifest.mjs <版本号> <tag> <owner/repo> <说明文件> <产物目录> <输出文件>')
  process.exit(1)
}

const targets = [
  ['windows-x86_64', `Quill_${version}_x64-setup.exe`],
  ['darwin-aarch64', `Quill_${version}_aarch64.app.tar.gz`],
  ['darwin-x86_64', `Quill_${version}_x64.app.tar.gz`],
  ['linux-x86_64', `Quill_${version}_amd64.AppImage`],
]

const platforms = {}
for (const [key, name] of targets) {
  const sigPath = join(dir, `${name}.sig`)
  if (!existsSync(join(dir, name)) || !existsSync(sigPath)) {
    console.log(`跳过 ${key}：缺 ${name} 或它的 .sig`)
    continue
  }
  platforms[key] = {
    signature: readFileSync(sigPath, 'utf8').trim(),
    url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
  }
  console.log(`收录 ${key}：${name}`)
}

if (!Object.keys(platforms).length) {
  console.error('一个平台都没有，不生成 latest.json')
  process.exit(1)
}

const manifest = {
  version,
  notes: readFileSync(notesFile, 'utf8'),
  pub_date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  platforms,
}
writeFileSync(outFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`已写入 ${outFile}（version ${version}，${Object.keys(platforms).length} 个平台）`)
