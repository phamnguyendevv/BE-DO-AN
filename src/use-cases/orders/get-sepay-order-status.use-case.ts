import { Inject, Injectable } from '@nestjs/common'

import {
  OrderStatusEnum,
  PaymentStatusEnum,
} from '@domain/entities/order-enums.entity'
import {
  BOOKSTORE_ORDER_REPOSITORY,
  IBookstoreOrderRepositoryInterface,
} from '@domain/repositories/bookstore-order.repository.interface'

export interface GetSepayOrderStatusResult {
  success: boolean
  found: boolean
  orderCode?: string
  payment: string
  status: string
  total?: number
  expiresAt?: Date | null
}

@Injectable()
export class GetSepayOrderStatusUseCase {
  constructor(
    @Inject(BOOKSTORE_ORDER_REPOSITORY)
    private readonly orderRepository: IBookstoreOrderRepositoryInterface,
  ) {}

  async execute(orderCode: string): Promise<GetSepayOrderStatusResult> {
    const cleanCode = (orderCode || '').trim().toUpperCase()
    const codeMatch = cleanCode.match(/^(?:ORD|DH)[-_]?(\d+(?:-\d+)?)$/)
    const numericOnly = /^\d+(?:-\d+)?$/.test(cleanCode) ? cleanCode : ''
    const coreCode = codeMatch?.[1] || numericOnly

    const variants = Array.from(
      new Set(
        [
          cleanCode,
          ...(coreCode
            ? [
                `DH-${coreCode}`,
                `ORD-${coreCode}`,
                `DH${coreCode.replace(/-/g, '')}`,
                `ORD${coreCode.replace(/-/g, '')}`,
              ]
            : []),
        ].filter(Boolean),
      ),
    )

    const order = await this.orderRepository.findOrderByCodeVariants(variants)

    if (!order) {
      return {
        success: false,
        found: false,
        payment: PaymentStatusEnum.Unpaid,
        status: OrderStatusEnum.Pending,
      }
    }

    return {
      success: true,
      found: true,
      orderCode: order.orderCode,
      payment: String(order.payment),
      status: String(order.status),
      total: Number(order.total),
      expiresAt: order.expiresAt ?? null,
    }
  }
}
