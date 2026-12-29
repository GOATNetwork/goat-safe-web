import { signatures } from '@/tests/fixtures/reviewSignatures'
import { encodeTransactionMagicLink } from '../txMagicLink'
import { spawn, execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import { Contract, constants, providers, utils, Wallet } from 'ethers'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { prepareExecution, simulateExecution } from '../txExecutionAdapter'
import { receiptOutcome } from '../receipts'
import { call, encodeBatch, reviewCalls, versions } from './calls'
import { prepareSignedFile, mergeSignedFiles } from '../signedFiles'

const chainId = '2345'
const target = '0x' + '77'.repeat(20)
const calls = [call({ to: target, value: '1', data: '0x' }), call({ to: target, value: '2', data: '0x' })]
const transaction = (version: string, nonce: number, fail: boolean) => {
  const to = getGoatCanonicalDeployments(version).multiSendCallOnly!.networkAddresses[chainId]
  return {
    to,
    value: '0',
    operation: 1,
    nonce,
    data: encodeBatch(fail ? [calls[0], { ...calls[1], to: '0x' + '88'.repeat(20) }] : calls),
    safeTxGas: '250000',
    gasToken: constants.AddressZero,
    gasPrice: '0',
    refundReceiver: constants.AddressZero,
    baseGas: '0',
  }
}
it.each(versions)('checks the actual %s call-only deployment before decoding', (version) => {
  const data = transaction(version, 0, false)
  expect(reviewCalls(data, chainId, version)).toEqual(calls)
  expect(() =>
    reviewCalls(
      { ...data, to: getGoatCanonicalDeployments(version).multiSend!.networkAddresses[chainId] },
      chainId,
      version,
    ),
  ).toThrow()
})

// Opt-in. Input maps deployment addresses to eth_getCode results, pinned by
// safe-deployments. Only the new loopback Anvil instance receives transactions.
const path = process.env.GOAT_BATCH_TEST_CODE
if (path)
  it.each(
    versions.flatMap((version) => [
      { version, threshold: 2, count: 3 },
      { version, threshold: 3, count: 5 },
    ]),
  )(
    'executes success and atomic failure on Anvil with Safe $version ($threshold/$count)',
    async ({ version, threshold, count }) => {
      const rpc = path === 'rpc' ? new providers.JsonRpcProvider('https://rpc.goat.network') : undefined
      const codes = rpc ? {} : JSON.parse(readFileSync(path, 'utf8'))
      const node = spawn('anvil', ['--port', '0', '--host', '127.0.0.1', '--chain-id', chainId])
      try {
        const port = await new Promise<number>((resolve, reject) => {
          node.on('error', reject)
          node.stdout.on('data', (chunk) => {
            const match = /Listening on 127\.0\.0\.1:(\d+)/.exec(chunk.toString())
            if (match) resolve(Number(match[1]))
          })
          node.on('exit', () => reject(new Error('Anvil stopped')))
        })
        const provider = new providers.JsonRpcProvider('http://127.0.0.1:' + port)
        provider.pollingInterval = 50
        expect((await provider.getNetwork()).chainId).toBe(2345)
        const d = getGoatCanonicalDeployments(version)
        const browserTest = process.env.GOAT_QA_EXPORT === '1' && version === '1.5.0' && threshold === 3
        const deployments = [d.safeL2Singleton!, d.proxyFactory!, d.multiSendCallOnly!]
        if (browserTest)
          deployments.push(d.multiSend!, d.fallbackHandler!, d.signMessageLib!, d.createCall!, d.simulateTxAccessor!)
        for (const deployment of deployments) {
          const addr = deployment.networkAddresses[chainId]
          const code = rpc ? await rpc.getCode(addr) : codes[addr]
          expect(Object.values(deployment.deployments).some((x) => x.codeHash === utils.keccak256(code))).toBe(true)
          await provider.send('anvil_setCode', [addr, code])
        }
        await provider.send('anvil_setCode', ['0x' + '88'.repeat(20), '0x60006000fd'])
        const sender = provider.getSigner(0)
        const owners = Array.from({ length: count }, (_, i) => new Wallet(utils.id('local test ' + i)))
        const factory = new Contract(d.proxyFactory!.networkAddresses[chainId], d.proxyFactory!.abi, sender)
        const singleton = d.safeL2Singleton!
        const safeInterface = new utils.Interface(singleton.abi)
        const init = safeInterface.encodeFunctionData('setup', [
          owners.map((o) => o.address),
          threshold,
          constants.AddressZero,
          '0x',
          constants.AddressZero,
          constants.AddressZero,
          0,
          constants.AddressZero,
        ])
        const params = [singleton.networkAddresses[chainId], init, 1]
        const safeAddress: string = await factory.callStatic.createProxyWithNonce(...params)
        await (await factory.createProxyWithNonce(...params)).wait()
        const safe = new Contract(safeAddress, safeInterface, provider)
        await provider.send('anvil_setBalance', [safeAddress, '0x1000'])
        const scope = { chainId, safeAddress }
        for (const nonce of [0, 1]) {
          const data = transaction(version, nonce, nonce === 1)
          const hash = await safe.getTransactionHash(
            data.to,
            data.value,
            data.data,
            1,
            data.safeTxGas,
            0,
            0,
            data.gasToken,
            data.refundReceiver,
            nonce,
          )
          const files = await Promise.all(
            owners.slice(0, 3).map(async (owner) => {
              const sig = utils.joinSignature(owner._signingKey().signDigest(hash))
              return (
                await prepareSignedFile(provider, scope, new EternalSafeTransaction(data, { [owner.address]: sig }, 1))
              ).text
            }),
          )
          // For a 3/5 Safe, B and C receive A's starting file independently.
          // Reimporting AB together with AC must still yield exactly A, B, C.
          let replies = files
          if (threshold === 3) {
            const [ab, ac] = await Promise.all(
              files.slice(1).map((f) => mergeSignedFiles(provider, scope, [files[0], f])),
            )
            expect(ab.verified.signatures.size).toBe(2)
            await expect(prepareExecution(provider, scope, ab.verified, await sender.getAddress())).rejects.toThrow()
            replies = [ac.text, ab.text, ab.text]
          }
          if (browserTest && nonce === 0) {
            // Local balanceOf fixtures for USDC.g (1.234567) and USDT.g (0.000001).
            await provider.send('anvil_setCode', [
              '0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA',
              '0x6212d68760005260206000f3',
            ])
            await provider.send('anvil_setCode', [
              '0x88f811007a7D7440A8ca28b214e7774cf4a7F79f',
              '0x600160005260206000f3',
            ])
            // Local custom token: decimals() = 6, balanceOf() = 1234567, other selectors return a zero word.
            const customToken = '0x' + '57'.repeat(20)
            await provider.send('anvil_setCode', [
              customToken,
              '0x60003560e01c8063313ce56714600602906370a08231146212d687020160005260206000f3',
            ])
            const a = await mergeSignedFiles(provider, scope, [files[0]])
            const encoded = encodeTransactionMagicLink({
              data: a.verified.data,
              signatures: a.verified.signatures,
            } as typeof a.verified)
            // A separate preview-only proposal exercises pagination and every built-in decoder.
            const abi = new utils.Interface(signatures.map((s) => 'function ' + s))
            const previewCalls = signatures.map((signature, i) =>
              call({
                to: i === 8 ? safeAddress : target,
                value: '0',
                data: abi.encodeFunctionData(
                  signature,
                  abi
                    .getFunction(signature)
                    .inputs.map((p) =>
                      p.type === 'address'
                        ? owners[0].address
                        : p.type === 'bool'
                        ? true
                        : i === 2
                        ? constants.MaxUint256
                        : 4,
                    ),
                ),
              }),
            )
            const alternate = { ...data, data: encodeBatch(previewCalls) }
            const digest = await safe.getTransactionHash(
              alternate.to,
              0,
              alternate.data,
              1,
              alternate.safeTxGas,
              0,
              0,
              alternate.gasToken,
              alternate.refundReceiver,
              0,
            )
            const signed = utils.joinSignature(owners[0]._signingKey().signDigest(digest))
            const other = await prepareSignedFile(
              provider,
              scope,
              new EternalSafeTransaction(alternate, { [owners[0].address]: signed }, 1),
            )
            execFileSync(process.execPath, ['scripts/qa-static.cjs', '--handoff'], {
              input: JSON.stringify({
                port,
                customToken,
                safeAddress,
                encoded,
                files,
                replies,
                other: other.text,
                methodsToCheck: signatures.map((s) => s.split('(')[0]),
              }),
              stdio: ['pipe', 'inherit', 'inherit'],
              timeout: 90000,
            })
          }
          const merged = await mergeSignedFiles(provider, scope, replies)
          expect(merged.verified.signatures.size).toBe(3)
          const exec = await prepareExecution(provider, scope, merged.verified, await sender.getAddress())
          expect(exec.signers).toHaveLength(threshold)
          expect(await simulateExecution(provider, exec)).toBe(nonce === 0)
          // Deliberately mine the negative fixture, bypassing the UI gate only in this isolated test.
          const receipt = await (await sender.sendTransaction({ ...exec.request, gasLimit: 900000 })).wait()
          expect(receipt.status).toBe(1)
          expect(receiptOutcome({ version, safeAddress, expected: hash }, receipt)).toBe(nonce ? 'failure' : 'success')
          expect((await provider.getBalance(target)).toString()).toBe('3')
          expect((await safe.nonce()).toNumber()).toBe(nonce + 1)
        }
        if (threshold !== 2) return
        // Mock only the owner contracts. Safe must accept the expected EIP-1271
        // return value for this version, including two dynamic signature offsets.
        const magic = version === '1.5.0' ? '1626ba7e' : '20c13b0b'
        const returnsMagic = '0x63' + magic + '60e01b60005260206000f3'
        const a = owners[0].address,
          b = owners[1].address
        for (const who of [a, b]) await provider.send('anvil_setCode', [who, returnsMagic])
        const contractTx = new EternalSafeTransaction(
          transaction(version, 2, false),
          { [a]: '0x1201', [b]: '0x' + '11'.repeat(65) },
          1,
          { [a]: true, [b]: true },
        )
        const from = await sender.getAddress()
        const prepared = await prepareExecution(provider, scope, contractTx, from)
        expect(await simulateExecution(provider, prepared)).toBe(true)
        await provider.send('anvil_setCode', [
          a,
          returnsMagic.replace(magic, magic === '1626ba7e' ? '20c13b0b' : '1626ba7e'),
        ])
        await expect(prepareExecution(provider, scope, contractTx, from)).rejects.toThrow()
      } finally {
        node.kill()
      }
    },
    process.env.GOAT_QA_EXPORT === '1' ? 140000 : 30000,
  )
