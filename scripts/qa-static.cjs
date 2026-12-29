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
async function welcomeLayout(browser) {
  for (const width of [1511, 360, 390, 430, 768, 1024, 1280, 1440]) {
    const { page, errs } = await pageFor(browser, { width, height: 815 })
    await page.goto(host + '/welcome/')
    await page.waitForFunction(() => window.next?.router?.isReady)
    const help = page.getByText('Help', { exact: true }).first()
    const check = async () => {
      await help.scrollIntoViewIfNeeded()
      const hit = await help.evaluate((el) => {
        const link = el.closest('a,button,[role="button"]') || el
        const r = link.getBoundingClientRect()
        return link.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
      assert.ok(hit, 'Help is covered at ' + width)
    }
    await check()
    const paste = page.getByText('Paste signed JSON', { exact: true })
    await paste.focus()
    await page.keyboard.press('Enter')
    await page.locator('textarea').first().fill('{}')
    await page.getByText('Review pasted JSON', { exact: true }).click()
    await page.getByRole('alert').last().waitFor()
    await check()
    if (width < 1200)
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector('textarea').getBoundingClientRect().bottom <=
            document.querySelector('h1').getBoundingClientRect().top,
        ),
        'overlap at ' + width,
      )
    assert.deepEqual(errs, [])
    await page.close()
  }
}
// Optional Anvil integration. Each newPage has its own isolated storage.
// The only RPC destination is the test's loopback node, and browser reads are allowlisted.
async function handoff(browser) {
  const { port, safeAddress, encoded, files, replies, other, methodsToCheck } = JSON.parse(fs.readFileSync(0, 'utf8'))
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536)
  const pages = []
  const file = (text) => ({ name: 'test.signed.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  const url = host + '/transactions/queue/?safe=goat:' + safeAddress
  const methods = new Set([
    'eth_chainId',
    'net_version',
    'eth_blockNumber',
    'eth_getCode',
    'eth_getLogs',
    'eth_getBalance',
    'eth_getStorageAt',
    'eth_getTransactionCount',
    'eth_call',
    'eth_getBlockByNumber',
    'eth_getTransactionByHash',
    'eth_getTransactionReceipt',
    'eth_gasPrice',
    'eth_feeHistory',
    'eth_maxPriorityFeePerGas',
    'eth_estimateGas',
  ])
  const unexpected = []
  const errors = []
  async function open(width, link = false) {
    const { page, errs } = await pageFor(browser, { width, height: 815 })
    errors.push(errs)
    pages.push(page)
    await page.route('https://rpc.goat.network/**', async (r) => {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST,OPTIONS',
        'access-control-allow-headers': '*',
      }
      if (r.request().method() === 'OPTIONS') return r.fulfill({ headers, status: 204 })
      if (r.request().method() !== 'POST') return r.abort()
      const body = r.request().postDataJSON()
      for (const q of [].concat(body)) {
        if (!methods.has(q.method)) {
          unexpected.push(q.method)
          return r.abort()
        }
      }
      const rpc = await fetch('http://127.0.0.1:' + port, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      })
      return r.fulfill({ headers, contentType: 'application/json', body: await rpc.text() })
    })
    await page.goto(link ? host + '/transactions/tx/?safe=goat:' + safeAddress + '&tx=' + encoded : url)
    return page
  }
  const action = (page) => page.getByTestId('single-group-actions').getByRole('button')
  const load = async (page, texts) => {
    await page.getByText('Import signed files', { exact: true }).first().click()
    await page.getByRole('dialog').locator('input[type=file]').setInputFiles(texts.map(file))
  }
  const merge = async (page, count) => {
    const dialog = page.getByRole('dialog')
    await dialog.getByText(new RegExp(count + ' of 3 verified signatures')).waitFor()
    await action(page).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  try {
    const a = await open(1280),
      b = await open(390, true),
      c = await open(768)
    await b.getByText(/1 of 3 verified signatures/).waitFor()
    assert.ok(await action(b).isEnabled())
    const before = await action(b).boundingBox()
    assert.ok(before && before.y + before.height <= 815 && before.x + before.width <= 390)
    await b
      .getByRole('dialog')
      .locator('.MuiDialogContent-root')
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
    assert.deepEqual(await action(b).boundingBox(), before)
    await b.getByRole('button', { name: 'Cancel' }).click()
    await b.goto(url)
    await b.getByText(/No proposals saved/).waitFor()
    await load(b, [files[0]])
    await merge(b, 1)
    await load(b, [files[1]])
    await merge(b, 2)
    await load(c, [files[0], files[2]])
    await merge(c, 2)
    await load(a, [files[0], other])
    const dialog = a.getByRole('dialog')
    await dialog.getByText(/3\/5 → 4\/5/).waitFor()
    await dialog.getByText('Unlimited approval', { exact: true }).waitFor()
    for (const name of methodsToCheck.slice(0, 10)) assert.ok((await dialog.innerText()).includes(name + '('), name)
    await dialog.getByRole('button', { name: 'Go to page 2' }).click()
    for (const name of methodsToCheck.slice(10)) assert.ok((await dialog.innerText()).includes(name + '('), name)
    assert.equal(await action(a).count(), 0)
    assert.equal(await a.getByText('Review & import this group').count(), 2)
    await a.getByText('Review & import this group').first().click()
    await action(a).waitFor()
    await a.getByRole('button', { name: 'Cancel' }).click()
    const stored = await a.evaluate(() => JSON.parse(localStorage.getItem('GOATSAFE__addedTxs')))
    const saved = Object.values(stored['2345'])[0]
    assert.deepEqual(Object.keys(saved), [JSON.parse(files[0]).safeTxHash.toLowerCase()])
    await load(a, replies)
    await merge(a, 3)
    await load(c, [replies[1]])
    await merge(c, 3)
    await a.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: host })
    const copy = async (label, expected) => {
      await a.getByRole('button', { name: label, exact: true }).first().click()
      assert.equal(await a.evaluate(() => navigator.clipboard.readText()), expected)
    }
    await copy('Copy 0x address', safeAddress)
    await copy('Copy goat:0x…', 'goat:' + safeAddress)
    await a.goto(host + '/new-safe/load/?chain=goat')
    const name = a.locator('input[name=name]'),
      address = a.locator('input[name=address]')
    await name.fill('QA Safe')
    await address.fill('eth:' + safeAddress)
    await address.blur()
    const next = a.getByRole('button', { name: 'Next' })
    assert.ok(await next.isDisabled())
    await address.fill('goat:' + safeAddress)
    await address.blur()
    await next.click()
    await a.getByText('Optional: Provide a name for each owner.').waitFor()
    await a.getByRole('button', { name: 'Back' }).click()
    assert.equal(await name.inputValue(), 'QA Safe')
    await address.fill(safeAddress)
    await address.blur()
    await next.click()
    await a.getByText('Optional: Provide a name for each owner.').waitFor()
    await next.click()
    await a.getByText('QA Safe', { exact: true }).waitFor()
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors.flat(), [])
    console.log('Anvil handoff passed across three isolated contexts')
  } catch (e) {
    for (const page of pages) {
      const details = page.getByText('Details', { exact: true }).first()
      if (await details.isVisible()) await details.click({ timeout: 600 }).catch(() => {})
      console.error((await page.locator('body').innerText()).slice(-800))
    }
    console.error(errors, unexpected)
    throw e
  }
}
// Exercise the real wallet picker. Providers and accounts are local test doubles.
async function injectedRouting(browser) {
  for (const legacy of [false, true]) {
    const { page, errs } = await pageFor(browser, { width: 1280, height: 850 })
    await page.addInitScript((legacy) => {
      window.accountRequests = []
      const provider = (label, digit) => ({
        isMetaMask: true,
        on: () => {},
        removeListener: () => {},
        request: async ({ method }) => {
          switch (method) {
            case 'eth_requestAccounts':
              window.accountRequests.push(label)
              return ['0x' + digit.repeat(40)]
            case 'eth_accounts':
              return ['0x' + digit.repeat(40)]
            case 'eth_chainId':
              return '0x929'
            case 'net_version':
              return '2345'
            case 'eth_getBalance':
              return '0x0'
            case 'eth_getCode':
              return '0x'
            default:
              throw Error('Unexpected test wallet method ' + method)
          }
        },
      })
      const rabby = { ...provider('Rabby', '2'), isRabby: true }
      window.ethereum = rabby
      if (legacy) {
        rabby.providers = [rabby, provider('MetaMask', '1')]
      } else {
        window.addEventListener('eip6963:requestProvider', () =>
          window.dispatchEvent(
            new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'io.rabby' }, provider: rabby } }),
          ),
        )
      }
    }, legacy)
    await page.goto(host + '/welcome/')
    await page.waitForFunction(() => window.next?.router?.isReady)
    await page
      .getByRole('button', { name: /^Connect/ })
      .first()
      .click()
    const picker = page.locator('onboard-v2')
    const rabby = picker.getByText('Rabby Wallet', { exact: true })
    await rabby.first().waitFor()
    const meta = picker.getByText('MetaMask', { exact: true })
    if (!legacy) assert.equal(await meta.count(), 0, 'Rabby must not appear as MetaMask')
    await (legacy ? meta : rabby).first().click()
    const center = page.getByTestId('open-account-center')
    await center.getByText(legacy ? /0x1111/ : /0x2222/).waitFor()
    assert.deepEqual(await page.evaluate(() => window.accountRequests), [legacy ? 'MetaMask' : 'Rabby'])
    assert.deepEqual(errs, [])
    await page.close()
  }
}
async function coldLoad(browser, flow) {
  for (const scheme of ['light', 'dark']) {
    const { page, release, errs } = await pageFor(browser, { width: 1280, height: 850 }, true, scheme)
    await page.goto(host + '/new-safe/' + flow + '/?chain=goat', { waitUntil: 'commit' })
    const input = page.locator('input[name=name]')
    await input.waitFor()
    assert.ok(await input.isDisabled(), 'The server-rendered form must not accept an unregistered name')
    release()
    await page.waitForLoadState('load')
    await input.fill('QA ' + scheme)
    await input.blur()
    await page.waitForFunction(() => window.next?.router?.isReady)
    assert.equal(await input.inputValue(), 'QA ' + scheme)
    assert.equal(await page.locator('form [role=combobox]').count(), 0)
    assert.deepEqual(errs, [])
    await page.close()
  }
}
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM, headless: true })
  try {
    console.log(
      'Chromium',
      browser.version(),
      fs.readdirSync(path.join(root, '_next/static')).filter((n) => !['chunks', 'css', 'media'].includes(n)),
    )
    if (process.argv.includes('--handoff')) return await handoff(browser)
    await injectedRouting(browser)
    await smoke(browser)
    await notificationRace(browser)
    await welcomeLayout(browser)
    await coldLoad(browser, 'load')
    await coldLoad(browser, 'create')
    console.log('Static checks passed')
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
