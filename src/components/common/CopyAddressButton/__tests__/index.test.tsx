import { act, render, waitFor } from '@/tests/test-utils'
import { checksumAddress } from '@/utils/addresses'
import { faker } from '@faker-js/faker'
import CopyAddressButton from '..'

const originalClipboard = { ...global.navigator.clipboard }

class FakeClipboard {
  private text = ''
  readText() {
    return Promise.resolve(this.text)
  }

  async writeText(text: string) {
    this.text = text
  }
}

describe('CopyAddressButton', () => {
  beforeAll(() => {
    //@ts-ignore
    navigator.clipboard = new FakeClipboard()
  })

  beforeEach(() => {
    navigator.clipboard.writeText('')
  })

  afterAll(() => {
    //@ts-ignore
    navigator.clipboard = originalClipboard
  })
  it.each([
    [true, 'goat', 'address with goat prefix', 'goat:'],
    [false, 'goat', '0x address', ''],
    [true, undefined, '0x address', ''],
  ] as const)(
    'describes the actual clipboard format for copyPrefix=%s and prefix=%s',
    async (copyPrefix, prefix, label, expected) => {
      const address = '0x' + '12'.repeat(20)
      const result = render(<CopyAddressButton address={address} copyPrefix={copyPrefix} prefix={prefix} />)
      await act(async () => {
        result.getByRole('button', { name: 'Copy ' + label }).click()
      })
      expect(await navigator.clipboard.readText()).toBe(expected + address)
      expect(await result.findByText('Copied ' + label)).toBeInTheDocument()
    },
  )
  it('should copy a trusted address', async () => {
    const address = faker.finance.ethereumAddress()
    const result = render(<CopyAddressButton address={address} trusted />)

    act(() => {
      result.getByRole('button').click()
    })

    await waitFor(async () => {
      const copiedText = await navigator.clipboard.readText()
      expect(copiedText).toEqual(address)
    })
  })

  it('should show a confirmation modal when copying an untrusted address', async () => {
    const address = checksumAddress(faker.finance.ethereumAddress())
    const result = render(<CopyAddressButton address={address} trusted={false} />)

    act(() => {
      result.getByRole('button').click()
    })

    expect(result.getByText(address)).toBeVisible()
    expect(navigator.clipboard.readText()).resolves.toEqual('')

    act(() => {
      result.getByText('Proceed and copy').click()
    })

    await waitFor(async () => {
      const copiedText = await navigator.clipboard.readText()
      expect(copiedText).toEqual(address)
    })
  })

  it('should not copy an untrusted address if the modal gets closed', async () => {
    const address = checksumAddress(faker.finance.ethereumAddress())
    const result = render(<CopyAddressButton address={address} trusted={false} />)

    act(() => {
      result.getByRole('button').click()
    })

    expect(result.getByText(address)).toBeVisible()
    expect(navigator.clipboard.readText()).resolves.toEqual('')

    result.getByLabelText('close').click()

    await waitFor(async () => {
      expect(navigator.clipboard.readText()).resolves.toEqual('')
      expect(result.queryByText(address)).not.toBeVisible()
    })
  })
})
