import { beforeEach, describe, expect, it } from 'vitest'
import { parseEther } from 'viem'
import { createSSRApp, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'

import { useScans } from '../composables/useScans'
import { useSession } from '../composables/useSession'
import type { ChainData } from '../services/chainData'
import { A, C, DEPLOYMENT, initialState, midDemoState, pallet } from '../testing/fixture'
import { PalletStatus } from '../types/contracts'
import DashboardView from './DashboardView.vue'
import ExceptionsView from './ExceptionsView.vue'
import InventoryView from './InventoryView.vue'
import TransfersView from './TransfersView.vue'

const ADMIN = 0
const SUPPLIER_A = 1
const RETAILER_B = 2
const WAREHOUSE_C = 3
const RESOLVER = 4

const session = useSession()
const scans = useScans()

function given(accountIndex: number, state: ChainData) {
  session.connection.value = { status: 'ready', deployment: DEPLOYMENT }
  session.data.value = state
  session.selectAccount(accountIndex)
}

async function render(view: Component, accountIndex: number, state: ChainData) {
  given(accountIndex, state)
  const html = await renderToString(createSSRApp(view))
  const text = html
    .replace(/<!--.*?-->/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
  return { html, text }
}

function scan(accountIndex: number, state: ChainData, ...codes: string[]) {
  given(accountIndex, state)
  codes.forEach((code) => scans.record(code))
}

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

beforeEach(() => {
  session.data.value = null
  scans.scans.value = []
})

describe('Dashboard', () => {
  it('shows Supplier A holding all ten pallets at the start', async () => {
    const { text } = await render(DashboardView, SUPPLIER_A, initialState())
    expect(text).toContain('Supplier A Simulated')
    expect(text).toContain('Token balance 100 CPT')
    expect(text).toContain('Locked deposit 0 CPT')
    expect(text).toContain('Pallets held 10 Pallets 1–10')
    expect(text).toContain('Retired pallets 0 None')
    expect(text).toContain('Nothing is on its way to Supplier A.')
    expect(text).toContain('Supplier A has nothing in transit.')
    expect(text).toContain('Total locked 0 CPT')
  })

  it('shows balance, locked deposit, pallets and outgoing transfers for Retailer B', async () => {
    const { text } = await render(DashboardView, RETAILER_B, midDemoState())
    expect(text).toContain('Token balance 150 CPT')
    expect(text).toContain('Locked deposit 50 CPT')
    // B is still custodian of everything it has dispatched but not handed over.
    expect(text).toContain('Pallets held 5 Pallets 6–10')
    expect(text).toContain('Nothing is on its way to Retailer B.')
    expect(text).toContain('S3 Warehouse C 6, 8 7')
    expect(text).toContain('S4 Supplier A 9 none')
    expect(text).toContain('Total locked 100 CPT')
    expect(text).toContain('Contract token balance 100 CPT Equals total locked')
    expect(text).toContain('Open disputes 1')
  })

  it('shows the incoming shipment to Warehouse C', async () => {
    const { text } = await render(DashboardView, WAREHOUSE_C, midDemoState())
    expect(text).toContain('Pallets held 5 Pallets 1–5')
    expect(text).toContain('Shipment From Awaiting receipt Disputed S3 Retailer B 6, 8 7')
    expect(text).toContain('Warehouse C has nothing in transit.')
  })

  it('counts a retired pallet separately from pallets held', async () => {
    const state = initialState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    const { text } = await render(DashboardView, SUPPLIER_A, state)
    expect(text).toContain('Pallets held 9 Pallets 1–6, 8–10')
    expect(text).toContain('Retired pallets 1 Pallets 7, written off')
  })

  it('shows no transfer lists for the Admin and the Resolver', async () => {
    for (const index of [ADMIN, RESOLVER]) {
      const { text } = await render(DashboardView, index, midDemoState())
      expect(text).toContain('Holds no pallets.')
      expect(text).toContain('Token balance 0 CPT')
      expect(text).toContain('Pallets held 0 None')
      expect(text).not.toContain('Pending incoming transfers')
      expect(text).toContain('Open disputes 1')
    }
  })

  it('labels where the data comes from', async () => {
    const { text } = await render(DashboardView, RETAILER_B, midDemoState())
    expect(count(text, 'On-chain')).toBe(4)
    expect(count(text, 'Simulated')).toBe(1)
  })
})

describe('Pallet Inventory', () => {
  it('lists every pallet with owner, custodian, status and deposit', async () => {
    const { html, text } = await render(InventoryView, RETAILER_B, midDemoState())
    expect(count(html, '<tr')).toBe(11) // header + 10 pallets
    expect(text).toContain('10 of 10 pallets')
    expect(text).toContain('1 Supplier A Warehouse C Held 10 CPT by Warehouse C None circularpack:pallet:1')
    expect(text).toContain(
      '6 Supplier A Retailer B In transfer 10 CPT by Retailer B To Warehouse C, shipment S3 circularpack:pallet:6',
    )
    expect(text).toContain(
      '7 Supplier A Retailer B Disputed 10 CPT by Retailer B (frozen) To Warehouse C, shipment S3 circularpack:pallet:7',
    )
    expect(text).toContain('10 Supplier A Retailer B Held 10 CPT by Retailer B None circularpack:pallet:10')
    expect(text).toContain('EPAL 1 Euro pallet (1200 x 800 mm)')
  })

  it('shows pallets at their owner without a deposit', async () => {
    const { text } = await render(InventoryView, SUPPLIER_A, initialState())
    expect(text).toContain('1 Supplier A Supplier A At owner None None circularpack:pallet:1')
  })

  it('shows a retired pallet', async () => {
    const state = initialState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    const { text } = await render(InventoryView, SUPPLIER_A, state)
    expect(text).toContain('7 Supplier A Supplier A Retired None None')
  })

  it('draws one QR code per pallet, each different', async () => {
    const { html } = await render(InventoryView, SUPPLIER_A, initialState())
    const codes = html.match(/<svg[\s\S]*?<\/svg>/g) ?? []
    expect(codes).toHaveLength(10)
    expect(html).toContain('aria-label="QR code for circularpack:pallet:7"')
    // Dark modules on a white background, whatever the page theme.
    expect(codes[0]).toContain('fill="#ffffff"')
    expect(codes[0]).toContain('fill="#000000"')
    const paths = codes.map((svg) => /<path d="([^"]+)"/.exec(svg)?.[1])
    expect(new Set(paths).size).toBe(10)
    expect(paths.every((path) => path !== undefined && path.length > 500)).toBe(true)
  })
})

describe('Transfers', () => {
  it('offers Supplier A all ten pallets and the next free label', async () => {
    const { html, text } = await render(TransfersView, SUPPLIER_A, initialState())
    expect(text).toContain('Create a shipment')
    expect(count(html, 'type="checkbox"')).toBe(10)
    expect(html).toContain('value="S1"')
    expect(text).toContain('Retailer B')
    expect(text).toContain('Warehouse C')
    // An organisation cannot send to itself.
    expect(html).not.toMatch(/<option[^>]*>\s*Supplier A\s*<\/option>/)
    expect(text).toContain('Dispatch 0 pallets')
    expect(text).toContain('No transfers have been accepted or cancelled yet.')
  })

  it('offers Retailer B only the pallet without an open transfer', async () => {
    const { text } = await render(TransfersView, RETAILER_B, midDemoState())
    expect(text).toContain('Pallet 10')
    expect(text).not.toContain('Pallet 6')
    expect(text).not.toContain('Pallet 7')
  })

  it('offers a scanner with manual entry and says that scans are local', async () => {
    const { html, text } = await render(TransfersView, WAREHOUSE_C, midDemoState())
    expect(text).toContain('Scan a pallet Local observation')
    expect(text).toContain('it is stored in this browser only and never changes custody')
    expect(text).toContain('Scan with camera')
    expect(text).toContain('Or enter a pallet ID')
    expect(html).toContain('placeholder="7 or circularpack:pallet:7"')
  })

  it('accepts nothing until a pallet is scanned or ticked', async () => {
    const { html, text } = await render(TransfersView, WAREHOUSE_C, midDemoState())
    expect(text).toContain('Shipment S3 from Retailer B')
    expect(text).toContain('Expected On-chain 2 Pallets 6, 8')
    expect(text).toContain('Scanned Local observation 0 None yet')
    expect(text).toContain('Not scanned 2 Pallets 6, 8')
    expect(text).toContain('6 #16 Pending Not scanned')
    expect(text).toContain('Scan the pallets that arrived, or tick them by hand.')
    expect(text).not.toContain('Deposit to lock')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Confirm receipt of 0\s+pallets/)
    expect(html).not.toMatch(/<input[^>]*checked[^>]*aria-label="Pallet 6 received"/)
  })

  it('compares the expected shipment with what Warehouse C scanned', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, 'circularpack:pallet:6')
    const { html, text } = await render(TransfersView, WAREHOUSE_C, state)

    expect(text).toContain('Expected On-chain 2 Pallets 6, 8')
    expect(text).toContain('Scanned Local observation 1 Pallets 6')
    expect(text).toContain('Not scanned 1 Pallets 8')
    expect(text).toMatch(/6 #16 Pending Scanned at \d/)
    expect(text).toContain('8 #18 Pending Not scanned')
    expect(text).toContain('7 #17 Disputed Waiting for the Resolver Not scanned')

    // The scanned pallet is ticked; the unscanned one is not.
    expect(html).toMatch(/<input[^>]*checked[^>]*aria-label="Pallet 6 received"/)
    expect(html).not.toMatch(/<input[^>]*checked[^>]*aria-label="Pallet 8 received"/)
    // The disputed pallet cannot be ticked at all.
    expect(html).not.toContain('aria-label="Pallet 7 received"')

    expect(text).toContain('Deposit to lock: 10 CPT')
    expect(text).toContain('Refunded to Retailer B: 10 CPT')
    expect(text).toContain('Confirm receipt of 1 pallet')
    expect(text).toContain('Pallet 6 is expected: shipment S3 from Retailer B.')
  })

  it('shows the deposit and the approval for a fully scanned shipment', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, 'circularpack:pallet:6', '8')
    const { text } = await render(TransfersView, WAREHOUSE_C, state)
    expect(text).toContain('Scanned Local observation 2 Pallets 6, 8')
    expect(text).toContain('Not scanned 0 All expected pallets were scanned')
    expect(text).toContain('Deposit to lock: 20 CPT')
    expect(text).toContain('Refunded to Retailer B: 20 CPT')
    expect(text).toContain('The escrow contract is approved for 0 CPT, so an approval is sent first.')
    expect(text).toContain('Confirm receipt of 2 pallets')
  })

  it('counts a pallet scanned twice once', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, '6', '6', 'circularpack:pallet:6')
    const { text } = await render(TransfersView, WAREHOUSE_C, state)
    expect(text).toContain('Scanned Local observation 1 Pallets 6')
    expect(text).toContain('Confirm receipt of 1 pallet')
  })

  it('records a wrong-destination scan as an exception and ticks nothing', async () => {
    const state = midDemoState()
    // Pallet 9 is on its way from B to A, but arrives at C.
    scan(WAREHOUSE_C, state, 'circularpack:pallet:9')
    const { html, text } = await render(TransfersView, WAREHOUSE_C, state)

    expect(text).toContain(
      'Incorrect delivery. Pallet 9 is addressed to Supplier A (shipment S4 from Retailer B), not to Warehouse C. Warehouse C cannot accept it.',
    )
    expect(html).toMatch(/<li class="exception"/)
    // Nothing on C's screen lets it accept pallet 9.
    expect(html).not.toContain('aria-label="Pallet 9 received"')
    expect(text).toContain('Scanned Local observation 0 None yet')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Confirm receipt of 0\s+pallets/)
  })

  it('lists unreadable codes and stray pallets among the scans', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, 'https://example.org', '99', '10')
    const { html, text } = await render(TransfersView, WAREHOUSE_C, state)
    expect(text).toContain('This is not a CircularPack pallet code.')
    expect(text).toContain('Pallet 99 is not registered.')
    expect(text).toContain(
      'Unexpected pallet. Pallet 10 is in the custody of Retailer B and no transfer has been created for it.',
    )
    expect(count(html, '<li class="exception"')).toBe(3)
  })

  it('keeps one account\'s scans out of another account\'s screen', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, '6', '9')
    const asB = await render(TransfersView, RETAILER_B, state)
    expect(asB.text).not.toContain('Scans by')
    expect(asB.text).not.toContain('Incorrect delivery')

    const asC = await render(TransfersView, WAREHOUSE_C, state)
    expect(asC.text).toContain('Scans by Warehouse C in this browser')
  })

  it('tells Warehouse C when its balance does not cover the deposit', async () => {
    const state = midDemoState()
    state.accounts[C].balance = parseEther('15')
    scan(WAREHOUSE_C, state, '6', '8')
    const { html, text } = await render(TransfersView, WAREHOUSE_C, state)
    expect(text).toContain('The wallet holds 15 CPT, but a deposit of 20 CPT is needed for 2 pallets.')
    expect(text).not.toContain('Deposit to lock')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Confirm receipt of 2\s+pallets/)
  })

  it('skips the approval when the allowance already covers the deposit', async () => {
    const state = midDemoState()
    state.accounts[C].allowance = parseEther('20')
    scan(WAREHOUSE_C, state, '6', '8')
    const { text } = await render(TransfersView, WAREHOUSE_C, state)
    expect(text).toContain('Deposit to lock: 20 CPT')
    expect(text).not.toContain('an approval is sent first')
  })

  it('takes no deposit from the owner', async () => {
    const state = midDemoState()
    scan(SUPPLIER_A, state, 'circularpack:pallet:9')
    const { text } = await render(TransfersView, SUPPLIER_A, state)
    expect(text).toContain('Shipment S4 from Retailer B')
    expect(text).toContain('Deposit to lock: 0 CPT (Supplier A owns these pallets)')
    expect(text).toContain('Refunded to Retailer B: 10 CPT')
    expect(text).not.toContain('an approval is sent first')
    expect(text).toContain('Confirm receipt of 1 pallet')
  })

  it('lets the sender cancel pending transfers but not disputed ones', async () => {
    const { html, text } = await render(TransfersView, RETAILER_B, midDemoState())
    expect(text).toContain('Shipment S3 to Warehouse C')
    expect(text).toContain('7 #17 Disputed Only the Resolver can close a disputed transfer')
    expect(text).toContain('Cancel all 2 pending transfers')
    expect(text).toContain('Shipment S4 to Supplier A')
    // 6, 8 and 9 each have a Cancel button; 7 does not.
    expect(count(html, '> Cancel </button>')).toBe(3)
  })

  it('lists completed transfers of the organisation, newest first', async () => {
    const { text } = await render(TransfersView, WAREHOUSE_C, midDemoState())
    expect(text).toMatch(/#19 S9 10 Retailer B Warehouse C Cancelled .* #15 S2 5 Retailer B Warehouse C Accepted/)
    // Transfers between A and B do not involve C.
    expect(text).not.toContain('#1 S1')
  })

  it('gives the Resolver and the Admin a read-only overview', async () => {
    for (const index of [RESOLVER, ADMIN]) {
      const { html, text } = await render(TransfersView, index, midDemoState())
      expect(text).toContain('is not an organisation, so it cannot send or receive pallets')
      expect(text).toContain('S3 Retailer B Warehouse C 6, 8 7')
      expect(text).toContain('S4 Retailer B Supplier A 9 none')
      expect(text).not.toContain('Create a shipment')
      expect(text).not.toContain('Scan a pallet')
      expect(html).not.toContain('<button')
      // They see every completed transfer.
      expect(text).toContain('#1 S1 1 Supplier A Retailer B Accepted')
    }
  })
})

describe('Exceptions', () => {
  it('lets the receiver report its pending pallets as missing or damaged', async () => {
    const { html, text } = await render(ExceptionsView, WAREHOUSE_C, midDemoState())
    expect(text).toContain('Report a missing or damaged pallet')
    expect(text).toContain('Warehouse C deposits nothing for a reported pallet')
    expect(text).toContain('6 #16 S3 Retailer B Missing Damaged')
    expect(text).toContain('8 #18 S3 Retailer B Missing Damaged')
    // Pallet 7 is already disputed, so it cannot be reported again.
    expect(html).not.toContain('aria-label="Report pallet 7 as damaged"')
    expect(html).toContain('aria-label="Report pallet 6 as missing"')
    expect(html).toContain('aria-label="Report pallet 8 as damaged"')
  })

  it('shows the open dispute with the frozen deposit to everyone involved', async () => {
    for (const index of [WAREHOUSE_C, RETAILER_B, SUPPLIER_A]) {
      const { text } = await render(ExceptionsView, index, midDemoState())
      expect(text).toMatch(/Disputes involving (Warehouse C|Retailer B|Supplier A) On-chain/)
      expect(text).toContain(
        '#1 7 Damaged Warehouse C Retailer B #17, S3 0x8c1f0000…000a90 Open 10 CPT of Retailer B frozen. Waiting for the Resolver.',
      )
    }
  })

  it('offers the sender nothing to report or resolve', async () => {
    const { html, text } = await render(ExceptionsView, RETAILER_B, midDemoState())
    expect(text).toContain('No pending transfer is addressed to Retailer B.')
    expect(text).not.toContain('Disputes waiting for a decision')
    expect(text).not.toContain('Resolve dispute')
    expect(html).not.toContain('type="radio"')
  })

  it('gives the Resolver a decision form for each open dispute', async () => {
    const { html, text } = await render(ExceptionsView, RESOLVER, midDemoState())
    expect(text).toContain('Disputes waiting for a decision On-chain')
    expect(text).toContain('Dispute 1: pallet 7 reported damaged')
    expect(text).toContain('Reported by Warehouse C (the intended receiver)')
    expect(text).toContain('Transfer #17, shipment S3, from Retailer B to Warehouse C')
    expect(text).toContain('Custodian Retailer B (the sender, until the dispute is resolved)')
    expect(text).toContain('Frozen deposit 10 CPT locked by Retailer B')
    expect(text).toContain(
      'Evidence hash 0x8c1f000000000000000000000000000000000000000000000000000000000a90',
    )
    expect(text).toContain('Verify file: choose the photo the reporter sent you')

    expect(count(html, 'type="radio"')).toBe(3)
    expect(text).toContain('Return to sender')
    expect(text).toContain('Reopen')
    expect(text).toContain('Forfeit to owner')
    // The default outcome moves no tokens, and its effect is spelled out.
    expect(text).toContain("Retailer B's deposit of 10 CPT stays locked. No tokens move.")
    expect(text).toContain('Resolve dispute 1')
    // The amount field appears only with the forfeit outcome.
    expect(text).not.toContain('Amount to the owner')

    // The Resolver is not an organisation and cannot report pallets.
    expect(text).not.toContain('Report a missing or damaged pallet')
    expect(text).toContain('All disputes On-chain')
  })

  it('shows the Resolver nothing to decide when no dispute is open', async () => {
    const { html, text } = await render(ExceptionsView, RESOLVER, initialState())
    expect(text).toContain('No dispute is open.')
    expect(text).toContain('No disputes have been opened.')
    expect(html).not.toContain('type="radio"')
  })

  it('shows the Admin every dispute but no way to resolve one', async () => {
    const { html, text } = await render(ExceptionsView, ADMIN, midDemoState())
    expect(text).toContain('All disputes On-chain')
    expect(text).toContain('#1 7 Damaged Warehouse C Retailer B')
    expect(text).not.toContain('Disputes waiting for a decision')
    expect(html).not.toContain('<button')
  })

  it('shows how each resolved dispute ended', async () => {
    const state = midDemoState()
    const base = state.disputes[0]
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    state.transfers[16] = { ...state.transfers[16], status: 2 }
    state.disputes = [
      { ...base, status: 1, outcome: 2, amountToOwner: parseEther('10') },
      { ...base, id: 2n, palletId: 8n, transferId: 18n, reason: 0, status: 1, outcome: 1 },
      { ...base, id: 3n, palletId: 6n, transferId: 16n, status: 1, outcome: 0 },
    ]
    const { text } = await render(ExceptionsView, RESOLVER, state)
    expect(text).toContain('Resolved Forfeit to owner : 10 CPT paid to Supplier A, pallet retired')
    expect(text).toContain('Resolved Reopen : transfer is pending again')
    expect(text).toContain('Resolved Return to sender : pallet stayed with Retailer B')
    expect(text).toContain('No dispute is open.')
  })

  it('lists wrong-destination scans as local observations with what to do', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, 'circularpack:pallet:9', '6', '99')
    // Every account in this browser sees the exceptions, including the sender.
    for (const index of [WAREHOUSE_C, RETAILER_B, RESOLVER]) {
      const { text } = await render(ExceptionsView, index, state)
      expect(text).toContain('Incorrect deliveries and unexpected pallets Local observation')
      expect(text).toContain('They are not on the chain and are not visible in other browsers.')
      expect(text).toContain(
        'Warehouse C Incorrect delivery. Pallet 9 is addressed to Supplier A (shipment S4 from Retailer B), not to Warehouse C. Warehouse C cannot accept it.',
      )
      expect(text).toContain(
        'Forward the pallet to Supplier A, or Retailer B can redirect it by cancelling transfer #20 and creating a new one.',
      )
      expect(text).toContain('Warehouse C Pallet 99 is not registered. Check the pallet and its label.')
      // The expected pallet 6 is not an exception.
      expect(text).not.toContain('Pallet 6 is expected')
    }
  })

  it('notes when a wrong-destination transfer has since been closed', async () => {
    const state = midDemoState()
    scan(WAREHOUSE_C, state, 'circularpack:pallet:9')
    // B cancels the transfer afterwards.
    const later = midDemoState()
    later.transfers[19] = { ...later.transfers[19], status: 2 }
    later.pallets[8] = pallet(9, later.pallets[8].custodian, PalletStatus.Held, later.pallets[8].custodian)
    const { text } = await render(ExceptionsView, RETAILER_B, later)
    expect(text).toContain('Transfer #20 is no longer open. Nothing further is needed.')
  })

  it('says so when no exception has been recorded', async () => {
    const { text } = await render(ExceptionsView, SUPPLIER_A, initialState())
    expect(text).toContain('No exception has been recorded.')
    expect(text).toContain('No pending transfer is addressed to Supplier A.')
  })
})
