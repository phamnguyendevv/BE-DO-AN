import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'

import { BalanceStockAuditUseCase } from '@use-cases/inventory/balance-stock-audit.use-case'
import { CreateExportReceiptUseCase } from '@use-cases/inventory/create-export-receipt.use-case'
import { CreateImportReceiptUseCase } from '@use-cases/inventory/create-import-receipt.use-case'
import { CreateStockAuditUseCase } from '@use-cases/inventory/create-stock-audit.use-case'
import { CreateWarehouseTransferUseCase } from '@use-cases/inventory/create-warehouse-transfer.use-case'
import { GetExportReceiptsUseCase } from '@use-cases/inventory/get-export-receipts.use-case'
import { GetImportReceiptsUseCase } from '@use-cases/inventory/get-import-receipts.use-case'
import { GetInventorySummaryUseCase } from '@use-cases/inventory/get-inventory-summary.use-case'
import { GetStockAuditsUseCase } from '@use-cases/inventory/get-stock-audits.use-case'
import { GetStockMovementsUseCase } from '@use-cases/inventory/get-stock-movements.use-case'
import { GetWarehouseTransfersUseCase } from '@use-cases/inventory/get-warehouse-transfers.use-case'
import { GetWarehousesUseCase } from '@use-cases/inventory/get-warehouses.use-case'

import { CheckPolicies } from '../common/decorators/check-policies.decorator'
import { User } from '../common/decorators/user.decorator'
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard'
import { PoliciesGuard } from '../common/guards/policies.guard'
import { CreateExportReceiptDto } from './dto/create-export-receipt.dto'
import { CreateImportReceiptDto } from './dto/create-import-receipt.dto'
import { GetListReceiptsDto } from './dto/get-list-receipts.dto'
import { GetStockMovementsDto } from './dto/get-stock-movements.dto'
import {
  CreateStockAuditControllerDto,
  GetListAuditsDto,
} from './dto/stock-audit.dto'
import {
  CreateWarehouseDto,
  CreateWarehouseTransferDto,
  GetInventorySummaryDto,
  GetListTransfersDto,
  UpdateWarehouseDto,
} from './dto/warehouse.dto'

@Controller('admin/inventory')
@ApiTags('Inventory - Kho Hàng')
@ApiResponse({ status: 401, description: 'No authorization token was found' })
@ApiResponse({ status: 403, description: 'Forbidden access' })
@ApiResponse({ status: 500, description: 'Internal error' })
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class InventoryController {
  constructor(
    private readonly createImportReceiptUseCase: CreateImportReceiptUseCase,
    private readonly getImportReceiptsUseCase: GetImportReceiptsUseCase,
    private readonly createExportReceiptUseCase: CreateExportReceiptUseCase,
    private readonly getExportReceiptsUseCase: GetExportReceiptsUseCase,
    private readonly getStockMovementsUseCase: GetStockMovementsUseCase,
    private readonly getInventorySummaryUseCase: GetInventorySummaryUseCase,
    private readonly createStockAuditUseCase: CreateStockAuditUseCase,
    private readonly getStockAuditsUseCase: GetStockAuditsUseCase,
    private readonly balanceStockAuditUseCase: BalanceStockAuditUseCase,
    private readonly getWarehousesUseCase: GetWarehousesUseCase,
    private readonly createWarehouseTransferUseCase: CreateWarehouseTransferUseCase,
    private readonly getWarehouseTransfersUseCase: GetWarehouseTransfersUseCase,
  ) {}

  @Get('summary')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tổng quan tồn kho & thống kê nhập xuất' })
  @CheckPolicies({ action: 'read', subject: 'StockMovement' })
  async getSummary(@Query() query: GetInventorySummaryDto) {
    return await this.getInventorySummaryUseCase.execute(query.warehouseId)
  }

  // ===== DANH SÁCH & QUẢN LÝ KHO =====
  @Get('warehouses')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách kho hàng kèm thống kê tồn kho' })
  @CheckPolicies({ action: 'read', subject: 'Warehouse' })
  async getWarehouses() {
    return await this.getWarehousesUseCase.execute()
  }

  @Post('warehouses')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm kho hàng mới' })
  @CheckPolicies({ action: 'create', subject: 'Warehouse' })
  async createWarehouse(
    @Body() dto: CreateWarehouseDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    return await this.getWarehousesUseCase.create(dto, {
      id: user?.id,
      name: user?.username || user?.email || 'Admin',
    })
  }

  @Put('warehouses/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật thông tin kho hàng' })
  @CheckPolicies({ action: 'update', subject: 'Warehouse' })
  async updateWarehouse(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateWarehouseDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    return await this.getWarehousesUseCase.update(id, dto, {
      id: user?.id,
      name: user?.username || user?.email || 'Admin',
    })
  }

  @Delete('warehouses/:id')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Xóa kho hàng (hoặc ngưng hoạt động nếu đã phát sinh lịch sử giao dịch)',
  })
  @CheckPolicies({ action: 'delete', subject: 'Warehouse' })
  async deleteWarehouse(
    @Param('id', ParseIntPipe) id: number,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    return await this.getWarehousesUseCase.delete(id, {
      id: user?.id,
      name: user?.username || user?.email || 'Admin',
    })
  }

  // ===== CHUYỂN KHO NỘI BỘ =====
  @Post('transfer')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Tạo phiếu chuyển kho giữa các kho (ghi lịch sử & sổ kho)',
  })
  @CheckPolicies({ action: 'create', subject: 'WarehouseTransfer' })
  async createTransfer(
    @Body() dto: CreateWarehouseTransferDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    const createdBy = user?.username || user?.email || 'Admin'
    return await this.createWarehouseTransferUseCase.execute({
      ...dto,
      createdById: user!.id,
      createdBy,
    })
  }

  @Get('transfer')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lịch sử phiếu chuyển kho nội bộ' })
  @CheckPolicies({ action: 'read', subject: 'WarehouseTransfer' })
  async getTransfers(@Query() query: GetListTransfersDto) {
    return await this.getWarehouseTransfersUseCase.execute({
      ...query,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
    })
  }

  @Get('transfer/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Chi tiết phiếu chuyển kho' })
  @CheckPolicies({ action: 'read', subject: 'WarehouseTransfer' })
  async getTransferDetail(@Param('id', ParseIntPipe) id: number) {
    return await this.getWarehouseTransfersUseCase.getDetail(id)
  }

  // ===== PHIẾU NHẬP KHO =====
  @Post('import')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo phiếu nhập kho (tăng tồn kho & ghi sổ kho)' })
  @CheckPolicies({ action: 'create', subject: 'ImportReceipt' })
  async createImport(
    @Body() dto: CreateImportReceiptDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    const createdBy = user?.username || user?.email || 'Admin'
    return await this.createImportReceiptUseCase.execute({
      ...dto,
      createdById: user!.id,
      createdBy,
    })
  }

  @Get('import')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách phiếu nhập kho' })
  @CheckPolicies({ action: 'read', subject: 'ImportReceipt' })
  async getImports(@Query() query: GetListReceiptsDto) {
    return await this.getImportReceiptsUseCase.execute({
      ...query,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
    })
  }

  @Get('import/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Chi tiết phiếu nhập kho' })
  @CheckPolicies({ action: 'read', subject: 'ImportReceipt' })
  async getImportDetail(@Param('id', ParseIntPipe) id: number) {
    return await this.getImportReceiptsUseCase.getDetail(id)
  }

  // ===== PHIẾU XUẤT KHO =====
  @Post('export')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo phiếu xuất kho (giảm tồn kho & ghi sổ kho)' })
  @CheckPolicies({ action: 'create', subject: 'ExportReceipt' })
  async createExport(
    @Body() dto: CreateExportReceiptDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    const createdBy = user?.username || user?.email || 'Admin'
    return await this.createExportReceiptUseCase.execute({
      ...dto,
      createdById: user!.id,
      createdBy,
    })
  }

  @Get('export')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách phiếu xuất kho' })
  @CheckPolicies({ action: 'read', subject: 'ExportReceipt' })
  async getExports(@Query() query: GetListReceiptsDto) {
    return await this.getExportReceiptsUseCase.execute({
      ...query,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
    })
  }

  @Get('export/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Chi tiết phiếu xuất kho' })
  @CheckPolicies({ action: 'read', subject: 'ExportReceipt' })
  async getExportDetail(@Param('id', ParseIntPipe) id: number) {
    return await this.getExportReceiptsUseCase.getDetail(id)
  }

  // ===== SỔ KHO / BIẾN ĐỘNG TỒN KHO =====
  @Get('movements')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lịch sử biến động tồn kho (Sổ kho chi tiết)' })
  @CheckPolicies({ action: 'read', subject: 'StockMovement' })
  async getStockMovements(@Query() query: GetStockMovementsDto) {
    return await this.getStockMovementsUseCase.execute({
      ...query,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
    })
  }

  // ===== KIỂM KÊ KHO & CÂN BẰNG TỒN KHO =====
  @Post('audit')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo phiếu kiểm kê kho' })
  @CheckPolicies({ action: 'create', subject: 'StockMovement' })
  async createAudit(
    @Body() dto: CreateStockAuditControllerDto,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    return await this.createStockAuditUseCase.execute({
      ...dto,
      auditedBy: user?.username || user?.email || 'Admin',
      auditedById: user?.id,
    })
  }

  @Get('audit')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách phiếu kiểm kê kho' })
  @CheckPolicies({ action: 'read', subject: 'StockMovement' })
  async getAudits(@Query() query: GetListAuditsDto) {
    return await this.getStockAuditsUseCase.execute(query)
  }

  @Get('audit/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Chi tiết phiếu kiểm kê kho' })
  @CheckPolicies({ action: 'read', subject: 'StockMovement' })
  async getAuditDetail(@Param('id', ParseIntPipe) id: number) {
    return await this.getStockAuditsUseCase.getById(id)
  }

  @Post('audit/:id/balance')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cân bằng tồn kho theo phiếu kiểm kê (ghi log Sổ kho)',
  })
  @CheckPolicies({ action: 'update', subject: 'StockMovement' })
  async balanceAudit(
    @Param('id', ParseIntPipe) id: number,
    @User() user?: { id: number; username?: string; email?: string },
  ) {
    return await this.balanceStockAuditUseCase.execute(
      id,
      user?.username || user?.email || 'Admin',
      user?.id,
    )
  }
}
