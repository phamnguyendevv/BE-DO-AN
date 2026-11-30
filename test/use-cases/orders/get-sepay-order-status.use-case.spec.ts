import {
  OrderStatusEnum,
  PaymentStatusEnum,
} from '@domain/entities/order-enums.entity'
import { IBookstoreOrderRepositoryInterface } from '@domain/repositories/bookstore-order.repository.interface'

import { GetSepayOrderStatusUseCase } from '@use-cases/orders/get-sepay-order-status.use-case'

describe('GetSepayOrderStatusUseCase', () => {
  let orderRepository: jest.Mocked<
    Pick<IBookstoreOrderRepositoryInterface, 'findOrderByCodeVariants'>
  >
  let useCase: GetSepayOrderStatusUseCase

  beforeEach(() => {
    orderRepository = {
      findOrderByCodeVariants: jest.fn(),
    }
    useCase = new GetSepayOrderStatusUseCase(
      orderRepository as unknown as IBookstoreOrderRepositoryInterface,
    )
  })

  it('preserves suffixed order code variants without passing wildcard digits', async () => {
    orderRepository.findOrderByCodeVariants.mockResolvedValue({
      id: 1,
      orderCode: 'ORD-2025001-5',
      customerName: 'Test',
      customerPhone: '0900000000',
      customerAddress: 'HN',
      items: [],
      subtotal: 100000,
      discount: 0,
      shippingFee: 0,
      total: 100000,
      payment: PaymentStatusEnum.Paid,
      shippingMethod: 'POS',
      status: OrderStatusEnum.Delivered,
      expiresAt: null,
    })

    const result = await useCase.execute(' ord-2025001-5 ')

    expect(orderRepository.findOrderByCodeVariants).toHaveBeenCalledWith([
      'ORD-2025001-5',
      'DH-2025001-5',
      'DH20250015',
      'ORD20250015',
    ])
    expect(result).toEqual({
      success: true,
      found: true,
      orderCode: 'ORD-2025001-5',
      payment: PaymentStatusEnum.Paid,
      status: OrderStatusEnum.Delivered,
      total: 100000,
      expiresAt: null,
    })
  })

  it('returns found false when no matching order exists', async () => {
    orderRepository.findOrderByCodeVariants.mockResolvedValue(null)

    const result = await useCase.execute('ORD-9999999')

    expect(result).toEqual({
      success: false,
      found: false,
      payment: PaymentStatusEnum.Unpaid,
      status: OrderStatusEnum.Pending,
    })
  })
})
