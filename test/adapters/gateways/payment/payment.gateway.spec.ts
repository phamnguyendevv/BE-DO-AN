import { Test, TestingModule } from '@nestjs/testing'

import { PAYMENT_GATEWAY } from '@domain/services/payment-gateway.interface'

import { PaymentGateway } from '@adapters/gateways/payment/payment.gateway'

import { SePayModule } from '@modules/sepay.module'

jest.mock(
  '@infrastructure/config/environment/environment-config.validation',
  () => ({
    validate: jest.fn((config: Record<string, unknown>) => config),
  }),
)

describe('PaymentGateway', () => {
  let gateway: PaymentGateway

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PaymentGateway],
    }).compile()

    gateway = module.get<PaymentGateway>(PaymentGateway)
  })

  it('joins both raw and compact order rooms on subscribe_order', () => {
    const mockClient = {
      id: 'socket-1',
      join: jest.fn(),
      leave: jest.fn(),
    } as never

    const res = gateway.handleSubscribeOrder(mockClient, {
      orderCode: 'DH-514110',
    })

    expect(res).toEqual({ status: 'subscribed', room: 'order_DH-514110' })
    expect((mockClient as { join: jest.Mock }).join).toHaveBeenCalledWith([
      'order_DH-514110',
      'order_DH514110',
    ])
  })

  it('emits payment_success to both raw and compact order rooms and authenticated_payments', () => {
    const emitMock = jest.fn()
    const toMock = jest.fn().mockReturnValue({ emit: emitMock })
    gateway.server = { to: toMock } as never

    const payload = {
      orderCode: 'DH-514110',
      orderId: 123,
      amount: 2000,
      paymentStatus: 'PAID',
      gateway: 'MBBank',
    }

    gateway.emitPaymentSuccess(payload)

    expect(toMock).toHaveBeenNthCalledWith(1, [
      'order_DH-514110',
      'order_DH514110',
    ])
    expect(emitMock).toHaveBeenNthCalledWith(1, 'payment_success', payload)
    expect(toMock).toHaveBeenNthCalledWith(2, 'authenticated_payments')
    expect(emitMock).toHaveBeenNthCalledWith(
      2,
      'sepay_payment_received',
      payload,
    )
  })

  it('wires PAYMENT_GATEWAY with useExisting: PaymentGateway in SePayModule so both resolve to the same singleton', async () => {
    const providers = Reflect.getMetadata('providers', SePayModule) as Array<
      Record<string, unknown> | typeof PaymentGateway
    >
    const gatewayTokenProvider = providers.find(
      (provider) =>
        typeof provider === 'object' &&
        provider !== null &&
        provider.provide === PAYMENT_GATEWAY,
    )

    expect(gatewayTokenProvider).toEqual({
      provide: PAYMENT_GATEWAY,
      useExisting: PaymentGateway,
    })

    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentGateway,
        {
          provide: PAYMENT_GATEWAY,
          useExisting: PaymentGateway,
        },
      ],
    }).compile()

    expect(moduleRef.get(PAYMENT_GATEWAY)).toBe(moduleRef.get(PaymentGateway))
    await moduleRef.close()
  })
})
