export interface WarehouseTransferItem {
  bookId: number | string
  title: string
  quantity: number
}

export class WarehouseTransferEntity {
  public readonly id!: number
  public transferCode!: string
  public fromWarehouseId!: number
  public fromWarehouseName!: string
  public toWarehouseId!: number
  public toWarehouseName!: string
  public transferDate!: Date
  public totalItems!: number
  public note?: string
  public items!: WarehouseTransferItem[]
  public createdBy?: string
  public createdById?: number
  public idempotencyKey?: string
  public requestHash?: string
  public readonly createdAt!: Date
  public readonly updatedAt!: Date
}

export interface WarehouseTransferLineInput {
  bookId: number | string
  quantity: number
}

export interface CreateWarehouseTransferInput {
  idempotencyKey: string
  createdById: number
  createdBy?: string
  fromWarehouseId: number
  toWarehouseId: number
  transferDate?: string
  note?: string
  lines: WarehouseTransferLineInput[]
}
