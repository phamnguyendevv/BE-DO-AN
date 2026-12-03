import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

import { Type } from 'class-transformer'
import {
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator'

export class StockAuditItemDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsNumber()
  @IsNotEmpty()
  bookId!: number

  @ApiPropertyOptional({ example: 'Đắc Nhân Tâm' })
  @IsString()
  @IsOptional()
  title?: string

  @ApiPropertyOptional({ example: 50 })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  systemStock?: number

  @ApiProperty({ example: 48 })
  @Type(() => Number)
  @IsNumber()
  @IsNotEmpty()
  actualStock!: number

  @ApiPropertyOptional({ example: 'Hỏng 2 cuốn do ẩm ướt' })
  @IsString()
  @IsOptional()
  reason?: string
}

export class CreateStockAuditControllerDto {
  @ApiPropertyOptional({ example: 1, description: 'ID kho kiểm kê' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number

  @ApiPropertyOptional({ example: 'Kiểm kê kho sách định kỳ tháng 8/2026' })
  @IsString()
  @IsOptional()
  title?: string

  @ApiPropertyOptional({ example: '2026-08-27' })
  @IsString()
  @IsOptional()
  auditDate?: string

  @ApiPropertyOptional({ example: 'Kiểm kê toàn bộ kệ sách tiểu thuyết' })
  @IsString()
  @IsOptional()
  note?: string

  @ApiProperty({ type: [StockAuditItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StockAuditItemDto)
  items!: StockAuditItemDto[]
}

export class GetListAuditsDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  warehouseId?: number

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  page?: number

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  size?: number

  @ApiPropertyOptional({ example: 'DRAFT', enum: ['all', 'DRAFT', 'BALANCED'] })
  @IsOptional()
  @IsString()
  status?: string

  @ApiPropertyOptional({ example: 'tháng 8' })
  @IsOptional()
  @IsString()
  search?: string
}
