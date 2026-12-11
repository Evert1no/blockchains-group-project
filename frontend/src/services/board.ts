import type { Address } from 'viem'

import { PalletStatus, TransferStatus } from '../types/contracts'
import type { ChainData } from './chainData'
import { shipmentLabel } from './format'
import { activeTransferOf, sameAddress } from './selectors'

export type TileState =
  | 'resting'
  | 'outgoing'
  | 'disputed'

export interface BoardTile {
  palletId: bigint
  state: TileState
  deposit: boolean
  to: Address | null
  shipment: string | null
}

export interface BoardIncoming {
  palletId: bigint
  from: Address
  shipment: string
  disputed: boolean
}

export interface BoardColumn {
  address: Address
  name: string
  balance: bigint
  locked: bigint
  tiles: BoardTile[]
  incoming: BoardIncoming[]
  retired: bigint[]
}

export function boardColumns(data: ChainData): BoardColumn[] {
  return data.organisations.map((organisation) => {
    const account = data.accounts[organisation.address]
    const column: BoardColumn = {
      address: organisation.address,
      name: organisation.name,
      balance: account?.balance ?? 0n,
      locked: account?.locked ?? 0n,
      tiles: [],
      incoming: [],
      retired: [],
    }

    for (const pallet of data.pallets) {
      const transfer = activeTransferOf(data, pallet.id)

      if (sameAddress(pallet.custodian, organisation.address)) {
        if (pallet.status === PalletStatus.Retired) {
          column.retired.push(pallet.id)
          continue
        }
        column.tiles.push({
          palletId: pallet.id,
          state:
            transfer === undefined
              ? 'resting'
              : transfer.status === TransferStatus.Disputed
                ? 'disputed'
                : 'outgoing',
          deposit: pallet.depositAmount > 0n,
          to: transfer?.receiver ?? null,
          shipment: transfer ? shipmentLabel(transfer.shipmentId) : null,
        })
      } else if (transfer !== undefined && sameAddress(transfer.receiver, organisation.address)) {
        column.incoming.push({
          palletId: pallet.id,
          from: transfer.sender,
          shipment: shipmentLabel(transfer.shipmentId),
          disputed: transfer.status === TransferStatus.Disputed,
        })
      }
    }
    return column
  })
}
