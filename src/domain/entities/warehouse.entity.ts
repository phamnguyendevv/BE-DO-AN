export class WarehouseEntity {
  public readonly id!: number
  public code!: string
  public name!: string
  public address?: string
  public isDefault!: boolean
  public isActive!: boolean
  public readonly createdAt?: Date
  public readonly updatedAt?: Date
}

export interface WarehouseStockSummaryItem {
  warehouseId: number
  warehouseCode: string
  warehouseName: string
  isDefault: boolean
  stock: number
}

export class WarehouseStockEntity {
  public readonly id!: number
  public warehouseId!: number
  public bookId!: number
  public stock!: number
  public warehouse?: WarehouseEntity
  public readonly createdAt?: Date
  public readonly updatedAt?: Date
}

export interface CreateWarehouseInput {
  code: string
  name: string
  address?: string
  isDefault?: boolean
  isActive?: boolean
}

export interface UpdateWarehouseInput {
  code?: string
  name?: string
  address?: string
  isDefault?: boolean
  isActive?: boolean
}
