import { IPaginationParams } from '@domain/entities/search.entity'
import { WarehouseTransferEntity } from '@domain/entities/warehouse-transfer.entity'

export interface ISearchWarehouseTransferParams {
  size?: number
  page?: number
  search?: string
  fromWarehouseId?: number
  toWarehouseId?: number
  warehouseId?: number
  startDate?: Date
  endDate?: Date
}

export const WAREHOUSE_TRANSFER_REPOSITORY =
  'WAREHOUSE_TRANSFER_REPOSITORY_INTERFACE'

export interface IWarehouseTransferRepositoryInterface {
  findTransfers(params: ISearchWarehouseTransferParams): Promise<{
    data: WarehouseTransferEntity[]
    pagination: IPaginationParams
  }>
  findTransferById(id: number): Promise<WarehouseTransferEntity | null>
}
