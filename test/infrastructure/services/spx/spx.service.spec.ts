import { DataSource } from 'typeorm'

import { OrderStatusEnum } from '@domain/entities/order-enums.entity'

import { SpxService } from '@infrastructure/services/spx/spx.service'

describe('SpxService', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function createService(order: any) {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue(order),
      save: jest.fn().mockResolvedValue(order),
    }
    const dataSource = {
      getRepository: jest.fn().mockReturnValue(orderRepo),
    } as unknown as DataSource

    return {
      service: new SpxService(dataSource),
      orderRepo,
    }
  }

  it('tra cứu theo orderCode tự lấy trackingCode SPX của đơn để gọi API SPX', async () => {
    const { service } = createService({
      id: 10,
      orderCode: 'ORD-20261129-0001',
      trackingCode: 'SPXVN0312345678',
      customerName: 'Nguyễn Văn A',
      customerPhone: '0901234567',
      customerAddress: 'Hà Nội',
      shippingMethod: 'Shopee Xpress (SPX)',
      status: OrderStatusEnum.Shipping,
      subtotal: 150000,
      shippingFee: 25000,
      total: 175000,
      payment: 'UNPAID',
      items: [],
      createdAt: new Date('2026-11-29T08:00:00Z'),
      updatedAt: new Date('2026-11-29T08:00:00Z'),
    })

    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        retcode: 0,
        data: {
          tracking_list: [
            {
              status: '4',
              timestamp: 1732867200,
              message: 'Đang giao hàng tới người nhận',
              location: 'Bưu cục Cầu Giấy',
            },
          ],
        },
      }),
    })
    global.fetch = fetchMock as any

    const result = await service.trackOrder('ord-20261129-0001')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain(
      'sls_tracking_number=SPXVN0312345678',
    )
    expect(result.source).toBe('SPX_API')
    expect(result.trackingCode).toBe('SPXVN0312345678')
    expect(result.order?.orderCode).toBe('ORD-20261129-0001')
  })

  it('không gọi SPX API khi tra theo orderCode nhưng đơn chưa có trackingCode', async () => {
    const { service } = createService({
      id: 11,
      orderCode: 'ORD-20261129-0002',
      trackingCode: null,
      customerName: 'Trần Thị B',
      customerPhone: '0912345678',
      customerAddress: 'TP.HCM',
      shippingMethod: 'Shopee Xpress (SPX)',
      status: OrderStatusEnum.Preparing,
      subtotal: 200000,
      shippingFee: 20000,
      total: 220000,
      payment: 'PAID',
      items: [],
      createdAt: new Date('2026-11-29T09:00:00Z'),
      updatedAt: new Date('2026-11-29T09:00:00Z'),
    })

    const fetchMock = jest.fn()
    global.fetch = fetchMock as any

    const result = await service.trackOrder('ORD-20261129-0002')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.source).toBe('SYSTEM_ESTIMATE')
    expect(result.trackingCode).toBe('')
    expect(result.order?.orderCode).toBe('ORD-20261129-0002')
    expect(result.message).toContain('chưa gắn mã vận đơn SPX')
  })
})
