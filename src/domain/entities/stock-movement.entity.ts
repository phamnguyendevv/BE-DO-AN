export enum StockMovementTypeEnum {
  Import = 'IMPORT',
  Export = 'EXPORT',
  Sale = 'SALE',
  Restock = 'RESTOCK',
  Adjust = 'ADJUST',
  TransferOut = 'TRANSFER_OUT',
  TransferIn = 'TRANSFER_IN',
}

export type StockMovementType =
  | StockMovementTypeEnum
  | 'IMPORT'
  | 'EXPORT'
  | 'SALE'
  | 'RESTOCK'
  | 'ADJUST'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'

export class StockMovementEntity {
  public readonly id!: number
  public warehouseId?: number
  public warehouseName?: string
  public bookId!: number
  public bookTitle!: string
  public type!: StockMovementType
  public quantity!: number
  public beforeStock!: number
  public afterStock!: number
  public referenceCode?: string
  public note?: string
  public createdBy?: string
  public createdById?: number
  public readonly createdAt!: Date
}
