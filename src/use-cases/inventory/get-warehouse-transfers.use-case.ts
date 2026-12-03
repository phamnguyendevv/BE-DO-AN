import { Inject, Injectable } from '@nestjs/common'

import { IPaginationParams } from '@domain/entities/search.entity'
import { WarehouseTransferEntity } from '@domain/entities/warehouse-transfer.entity'
import {
  ISearchWarehouseTransferParams,
  IWarehouseTransferRepositoryInterface,
  WAREHOUSE_TRANSFER_REPOSITORY,
} from '@domain/repositories/warehouse-transfer.repository.interface'

@Injectable()
export class GetWarehouseTransfersUseCase {
  constructor(
    @Inject(WAREHOUSE_TRANSFER_REPOSITORY)
    private readonly transferRepository: IWarehouseTransferRepositoryInterface,
  ) {}

  async execute(params: ISearchWarehouseTransferParams): Promise<{
    data: WarehouseTransferEntity[]
    pagination: IPaginationParams
  }> {
    return await this.transferRepository.findTransfers(params)
  }

  async getDetail(id: number): Promise<WarehouseTransferEntity | null> {
    return await this.transferRepository.findTransferById(id)
  }
}
