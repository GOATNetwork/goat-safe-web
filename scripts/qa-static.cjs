// Run against the actual static export in an isolated Chromium context. Never use a wallet profile.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.QA_PLAYWRIGHT_PATH || 'playwright-core')
const fs = require('fs'),
  path = require('path')
const root = path.resolve('out'),
  host = 'http://127.0.0.1:8187'
async function pageFor(browser, viewport, hold = false, scheme = 'light') {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, colorScheme: scheme, serviceWorkers: 'block' })
  page.setDefaultTimeout(10000)
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 86)))
  let release
  const latch = new Promise((r) => (release = r))
  await page.route('**/*', async (r) => {
    const url = new URL(r.request().url())
    if (url.origin !== host) return r.abort()
    const file = path.join(root, url.pathname) + (url.pathname.endsWith('/') ? 'index.html' : '')
    if (!file.startsWith(root + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return r.abort()
    if (hold && file.includes('/pages/_app-') && file.endsWith('.js')) await latch
    return r.fulfill({ path: file })
  })
  return { page, errs, release }
}

async function smoke(browser) {
  const { page, errs } = await pageFor(browser, { width: 1511, height: 815 })
  await page.goto(host + '/welcome/')
  await page.waitForFunction(() => window.next?.router?.isReady)
  const paste = page.getByText('Paste signed JSON', { exact: true })
  await paste.click()
  await page.locator('textarea').first().fill('{}')
  await page.getByText('Review pasted JSON', { exact: true }).click()
  await page.getByRole('alert').last().waitFor()
  assert.equal(errs.length, 0, errs.join('\n'))
  await page.close()
}
// Exercise the actual notification helper in two tabs with shared IndexedDB.
async function notificationRace(browser) {
  const ts = require('typescript')
  const helper = ts
    .transpileModule(fs.readFileSync('src/services/tx/successNotice.ts', 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(/['"]idb-keyval['"]/, "'/idb.js'")
  const context = await browser.newContext()
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== host) return route.abort()
    if (url.pathname === '/idb.js') return route.fulfill({ path: require.resolve('idb-keyval/dist/index.js') })
    if (url.pathname === '/helper.js') return route.fulfill({ contentType: 'text/javascript', body: helper })
    return route.fulfill({ contentType: 'text/html', body: '<title>Storage test</title>' })
  })
  const pages = await Promise.all([context.newPage(), context.newPage()])
  await Promise.all(pages.map((p) => p.goto(host)))
  const claim = (page, hash) =>
    page.evaluate(async (h) => (await import('/helper.js')).claimSuccess('2345', '0xAb', h), hash)
  const results = await Promise.all([claim(pages[0], '0xABC'), claim(pages[1], '0xabc')])
  assert.equal(results.filter(Boolean).length, 1)
  await pages[0].reload()
  assert.equal(await claim(pages[0], '0xabc'), false)
  assert.equal(await claim(pages[1], '0xdef'), true)
  assert.equal(await claim(pages[0], '0xDEF'), false)
  await context.close()
}
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM, headless: true })
  try {
    console.log(
      'Chromium',
      browser.version(),
      fs.readdirSync(path.join(root, '_next/static')).filter((n) => !['chunks', 'css', 'media'].includes(n)),
    )
    await smoke(browser)
    await notificationRace(browser)
    console.log('Static checks passed')
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
