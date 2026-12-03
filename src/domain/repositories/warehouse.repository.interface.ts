import {
  UpdateWarehouseInput,
  WarehouseEntity,
} from '@domain/entities/warehouse.entity'

export const WAREHOUSE_REPOSITORY = 'WAREHOUSE_REPOSITORY_INTERFACE'

export interface WarehouseWithStats extends WarehouseEntity {
  totalTitles: number
  totalStock: number
  inventoryValue: number
}

export interface IWarehouseRepositoryInterface {
  findAll(): Promise<WarehouseEntity[]>
  findAllWithStats(): Promise<WarehouseWithStats[]>
  findById(id: number): Promise<WarehouseEntity | null>
  findByCode(code: string): Promise<WarehouseEntity | null>
  findDefault(): Promise<WarehouseEntity | null>
  updateWarehouse(
    id: number,
    payload: UpdateWarehouseInput,
  ): Promise<WarehouseEntity | null>
}
