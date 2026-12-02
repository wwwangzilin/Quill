// Cross-platform browser smoke test for the production Vite build.
// Covers the browser storage path, document switching, persisted edits, and mind-map rendering.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const host = '127.0.0.1'
const port = Number(process.env.CI_PREVIEW_PORT || 4178)
const url = process.env.APP_URL || `http://${host}:${port}/`
const server = spawn('pnpm', ['preview', '--host', host, '--port', String(port), '--strictPort'], {
  stdio: 'ignore',
  shell: process.platform === 'win32',
})
let browser
const errors = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  let ready = false
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(url)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      // Preview server is still starting.
    }
    await sleep(250)
  }
  assert.ok(ready, `Vite preview did not start at ${url}`)

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('.doc-item .t').first().waitFor({ timeout: 15_000 })
  await page.locator('.ProseMirror').waitFor({ timeout: 15_000 })
  assert.match(await page.locator('.doc-item .t').first().innerText(), /欢迎使用 Quill/)

  // Toggle to the mind map and back; this is the key cross-component rendering path.
  const mapTab = page.locator('.seg button').filter({ hasText: '导图' }).first()
  await mapTab.click()
  await page.locator('.mindmap svg').waitFor({ timeout: 10_000 })
  assert.ok((await page.locator('.mm-node').count()) > 0, 'mind map should render at least one node')
  await page.locator('.seg button').filter({ hasText: '写作' }).first().click()
  await page.locator('.ProseMirror').waitFor()

  // Create, edit, switch away, reload, and re-open to verify IndexedDB persistence.
  await page.locator('.sidebar .new-wrap > button').click()
  await page.locator('.tpl').filter({ hasText: '空白文档' }).click()
  await page.locator('.ProseMirror').fill('写入后切换文档，并在重新载入后仍应保留。')
  await sleep(1800)
  const createdId = await page.locator('.doc-item.active').getAttribute('data-doc-id')
  assert.ok(createdId, 'new document should be selected')

  const welcome = page.locator('.doc-item').filter({ hasText: '欢迎使用 Quill' }).first()
  await welcome.click()
  await page.waitForFunction(() => document.querySelector('.doc-title')?.value === '欢迎使用 Quill')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.doc-item .t').first().waitFor({ timeout: 15_000 })

  const created = page.locator(`.doc-item[data-doc-id="${createdId}"]`)
  await created.click()
  await page.waitForFunction(
    (id) => document.querySelector(`.doc-item.active[data-doc-id="${CSS.escape(id)}"]`) !== null,
    createdId,
  )
  assert.match(await page.locator('.ProseMirror').innerText(), /写入后切换文档/)

  assert.deepEqual(errors, [], `browser console/runtime errors: ${errors.join('\n')}`)
  console.log('Browser smoke passed: create/edit, switch/reload persistence, and mind-map render.')
} finally {
  await browser?.close()
  server.kill('SIGTERM')
}
