import { Inject, Injectable } from '@nestjs/common'

import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  IUserRepositoryInterface,
  USER_REPOSITORY,
} from '@domain/repositories/user.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

@Injectable()
export class ForgotPasswordUseCase {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepository: IUserRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
  ) {}

  async execute(email: string): Promise<string> {
    await this.checkUserExistence(email)

    const otp = Math.floor(Math.random() * 1000000)
      .toString()
      .padStart(6, '0')
    const key = `otp:${email}`

    await this.redisService.setValue(key, otp, 600)

    return 'Otp sent successfully'
  }

  private async checkUserExistence(email: string): Promise<void> {
    const user = await this.userRepository.getUserByEmail(email)

    if (!user) {
      throw this.exceptionsService.notFoundException({
        type: 'UserNotFoundException',
        message: 'Email này không tồn tại trong hệ thống',
      })
    }
  }
}
