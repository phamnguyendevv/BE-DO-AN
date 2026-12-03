import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

import { Type } from 'class-transformer'
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator'

export class GetInventorySummaryDto {
  @ApiPropertyOptional({ description: 'Lọc tổng quan theo ID kho' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number
}

export class CreateWarehouseDto {
  @ApiProperty({ description: 'Mã kho (duy nhất, VD: KHO-04)' })
  @IsString()
  @IsNotEmpty()
  code!: string

  @ApiProperty({ description: 'Tên kho hàng' })
  @IsString()
  @IsNotEmpty()
  name!: string

  @ApiPropertyOptional({ description: 'Địa chỉ kho' })
  @IsOptional()
  @IsString()
  address?: string

  @ApiPropertyOptional({ description: 'Đặt làm kho mặc định' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean

  @ApiPropertyOptional({ description: 'Trạng thái hoạt động', default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}

export class UpdateWarehouseDto {
  @ApiPropertyOptional({ description: 'Mã kho' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  code?: string

  @ApiPropertyOptional({ description: 'Tên kho' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string

  @ApiPropertyOptional({ description: 'Địa chỉ kho' })
  @IsOptional()
  @IsString()
  address?: string

  @ApiPropertyOptional({ description: 'Đặt làm kho mặc định' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean

  @ApiPropertyOptional({ description: 'Trạng thái hoạt động' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}

export class WarehouseTransferLineDto {
  @ApiProperty({ description: 'ID sách' })
  @IsNotEmpty()
  bookId!: number | string

  @ApiProperty({ description: 'Số lượng chuyển' })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  quantity!: number
}

export class CreateWarehouseTransferDto {
  @ApiProperty({
    description: 'Mã chống tạo phiếu chuyển trùng khi gửi lại yêu cầu',
  })
  @IsUUID()
  idempotencyKey!: string

  @ApiProperty({ description: 'ID kho nguồn' })
  @Type(() => Number)
  @IsNumber()
  fromWarehouseId!: number

  @ApiProperty({ description: 'ID kho đích' })
  @Type(() => Number)
  @IsNumber()
  toWarehouseId!: number

  @ApiPropertyOptional({ description: 'Ngày chuyển kho (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  transferDate?: string

  @ApiPropertyOptional({ description: 'Ghi chú / lý do chuyển' })
  @IsOptional()
  @IsString()
  note?: string

  @ApiProperty({
    type: [WarehouseTransferLineDto],
    description: 'Danh sách sản phẩm chuyển kho',
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WarehouseTransferLineDto)
  lines!: WarehouseTransferLineDto[]
}

export class GetListTransfersDto {
  @ApiPropertyOptional({ description: 'Từ khóa tìm kiếm' })
  @IsOptional()
  @IsString()
  search?: string

  @ApiPropertyOptional({ description: 'Số bản ghi / trang', default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  size?: number

  @ApiPropertyOptional({ description: 'Số trang', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  page?: number

  @ApiPropertyOptional({ description: 'ID kho nguồn' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  fromWarehouseId?: number

  @ApiPropertyOptional({ description: 'ID kho đích' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  toWarehouseId?: number

  @ApiPropertyOptional({ description: 'ID kho liên quan (nguồn hoặc đích)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  warehouseId?: number

  @ApiPropertyOptional({ description: 'Từ ngày (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  startDate?: string

  @ApiPropertyOptional({ description: 'Đến ngày (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  endDate?: string
}
