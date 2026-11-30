import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { IDatabaseConfig } from '@domain/config/database.interface'
import { IJwtConfig } from '@domain/config/jwt.interface'
import { ISepayConfig } from '@domain/config/sepay.interface'

@Injectable()
export class EnvironmentConfigService
  implements
    IDatabaseConfig,
    IJwtConfig,
    ISepayConfig
{
  constructor(private readonly configService: ConfigService) {}

  getNodeEnv(): string {
    return this.configService.get<string>('NODE_ENV') || ''
  }

  getDatabaseEngine(): string {
    return this.configService.get<string>('DATABASE_ENGINE') || ''
  }

  getDatabaseHost(): string {
    return this.configService.get<string>('DATABASE_HOST') || ''
  }

  getDatabasePort(): number {
    return this.configService.get<number>('DATABASE_PORT') || 0
  }

  getDatabaseUser(): string {
    return this.configService.get<string>('DATABASE_USER') || ''
  }

  getDatabasePassword(): string {
    return this.configService.get<string>('DATABASE_PASSWORD') || ''
  }

  getDatabaseName(): string {
    return this.configService.get<string>('DATABASE_NAME') || ''
  }

  getDatabaseSchema(): string {
    return this.configService.get<string>('DATABASE_SCHEMA') || 'public'
  }

  getDatabaseSync(): boolean {
    return this.configService.get<boolean>('DATABASE_SYNCHRONIZE') || false
  }

  getJwtSecret(): string {
    return this.configService.get<string>('JWT_SECRET') || ''
  }

  getJwtExpirationTime(): string {
    return this.configService.get<string>('JWT_EXPIRATION_TIME') || ''
  }

  getJwtRefreshSecret(): string {
    return this.configService.get<string>('JWT_REFRESH_SECRET') || ''
  }

  getMaintenanceMode(): boolean {
    return this.configService.get<boolean>('MAINTENANCE_MODE') || false
  }

  getMaintenanceMessage(): string | undefined {
    return this.configService.get<string>('MAINTENANCE_MESSAGE')
  }

  getJwtRefreshExpirationTime(): string {
    return this.configService.get<string>('JWT_REFRESH_EXPIRATION_TIME') || ''
  }

  getSepayBank(): string {
    return this.configService.get<string>('SEPAY_BANK') || ''
  }

  getSepayAccount(): string {
    return this.configService.get<string>('SEPAY_ACCOUNT') || ''
  }

  getSepayAccountName(): string {
    return this.configService.get<string>('SEPAY_ACCOUNT_NAME') || ''
  }

  getSepayWebhookSecret(): string {
    return this.configService.get<string>('SEPAY_WEBHOOK_SECRET') || ''
  }
}
