import { ApiProperty } from '@nestjs/swagger'

import { Type } from 'class-transformer'
import {
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator'

export class CheckDuplicateOrderItemDto {
  @ApiProperty({ example: 1, required: false })
  @IsOptional()
  bookId?: number | string | null

  @ApiProperty({ example: 'Đắc Nhân Tâm', required: false })
  @IsOptional()
  @IsString()
  title?: string

  @ApiProperty({ example: 'Đắc Nhân Tâm', required: false })
  @IsOptional()
  @IsString()
  bookTitle?: string

  @ApiProperty({ example: 1, required: false })
  @IsOptional()
  @IsNumber()
  @Min(1)
  quantity?: number

  @ApiProperty({ example: 85000, required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number
}

export class CheckDuplicateOrderDto {
  @ApiProperty({ example: '0987654321', required: true })
  @IsString()
  customerPhone!: string

  @ApiProperty({ type: [CheckDuplicateOrderItemDto], required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CheckDuplicateOrderItemDto)
  items?: CheckDuplicateOrderItemDto[]

  @ApiProperty({ example: 185000, required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  total?: number

  @ApiProperty({ example: 48, required: false })
  @IsOptional()
  @IsNumber()
  @Min(1)
  windowHours?: number
}
