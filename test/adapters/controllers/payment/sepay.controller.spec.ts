import { INestApplication, VersioningType } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'

import request from 'supertest'

import { GetSepayOrderStatusUseCase } from '@use-cases/orders/get-sepay-order-status.use-case'
import { ProcessSepayPaymentUseCase } from '@use-cases/orders/process-sepay-payment.use-case'

import { SePayController } from '@adapters/controllers/payment/sepay.controller'

import {
  ResponseInterceptor,
  SKIP_RESPONSE_WRAP_KEY,
} from '@infrastructure/common/interceptors/response.interceptor'
import { EnvironmentConfigService } from '@infrastructure/config/environment/environment-config.service'
import { SystemSettingsService } from '@infrastructure/services/settings/system-settings.service'

describe('SePayController', () => {
  let app: INestApplication
  let controller: SePayController
  let processSepayPaymentUseCase: { execute: jest.Mock }

  const webhookSecret = 'test-sepay-secret'

  beforeEach(async () => {
    processSepayPaymentUseCase = {
      execute: jest.fn().mockResolvedValue({
        success: true,
        message: 'Xác nhận thanh toán tự động SePay thành công!',
        orderCode: 'DH-505822',
        status: 'DELIVERED',
        payment: 'PAID',
        total: 2000,
      }),
    }

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [SePayController],
      providers: [
        {
          provide: GetSepayOrderStatusUseCase,
          useValue: { execute: jest.fn() },
        },
        {
          provide: ProcessSepayPaymentUseCase,
          useValue: processSepayPaymentUseCase,
        },
        {
          provide: EnvironmentConfigService,
          useValue: {
            getSepayWebhookSecret: jest.fn().mockReturnValue(webhookSecret),
            getNodeEnv: jest.fn().mockReturnValue('test'),
            getSepayBank: jest.fn().mockReturnValue('MBBank'),
            getSepayAccount: jest.fn().mockReturnValue('00977512982'),
          },
        },
        {
          provide: SystemSettingsService,
          useValue: {
            getSepaySettings: jest.fn().mockResolvedValue({}),
          },
        },
      ],
    }).compile()

    controller = moduleFixture.get<SePayController>(SePayController)
    app = moduleFixture.createNestApplication({ rawBody: true })
    app.useGlobalInterceptors(new ResponseInterceptor())
    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: ['1'],
      prefix: 'api/v',
    })
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  it('marks handleWebhook to skip ResponseInterceptor wrapping', () => {
    const skipWrap = Reflect.getMetadata(
      SKIP_RESPONSE_WRAP_KEY,
      controller.handleWebhook,
    )
    expect(skipWrap).toBe(true)
  })

  it('returns root-level { success: true } JSON with HTTP 200 for SePay webhook', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/payment/sepay/webhook')
      .set('Authorization', `Apikey ${webhookSecret}`)
      .send({
        gateway: 'MBBank',
        accountNumber: '00977512982',
        code: 'DH505822',
        content: 'DH505822',
        transferType: 'in',
        transferAmount: 2000,
      })
      .expect(200)

    expect(res.body).toEqual({
      success: true,
      message: 'Xác nhận thanh toán tự động SePay thành công!',
      orderCode: 'DH-505822',
      status: 'DELIVERED',
      payment: 'PAID',
      total: 2000,
    })
    expect(res.body.data).toBeUndefined()
  })
})
