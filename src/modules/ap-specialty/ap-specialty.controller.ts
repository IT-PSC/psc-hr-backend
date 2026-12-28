import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import { ApSpecialtyService } from './ap-specialty.service';
import {
  CreateApFundDto,
  CreateApFxRateDto,
  CreateApSupplierDto,
  CreateCatalogueDto,
  CreateDailyIngredientDto,
  CreatePettyCashDto,
  UpdateApFundDto,
  UpdateApSetupDto,
  UpdateApSupplierDto,
  UpdateCatalogueDto,
  UpdateDailyIngredientDto,
} from './dto/ap-specialty.dto';

@ApiTags('Accounts Payable')
@ApiBearerAuth()
@Controller('ap')
export class ApSpecialtyController {
  constructor(private readonly ap: ApSpecialtyService) {}

  @Get('catalogue')
  @RequirePermission('accounts_payable', 'view')
  @ApiOperation({ summary: 'List ingredient catalogue' })
  catalogue(@Query('active') active?: string) {
    return this.ap.listCatalogue(active);
  }

  @Post('catalogue')
  @RequirePermission('accounts_payable', 'create')
  @ApiOperation({ summary: 'Create catalogue item' })
  createCatalogue(@Body() dto: CreateCatalogueDto) {
    return this.ap.createCatalogue(dto);
  }

  @Patch('catalogue/:id')
  @RequirePermission('accounts_payable', 'edit')
  @ApiOperation({ summary: 'Update catalogue item' })
  updateCatalogue(@Param('id') id: string, @Body() dto: UpdateCatalogueDto) {
    return this.ap.updateCatalogue(id, dto);
  }

  @Get('daily-ingredients')
  @RequirePermission('ap_ingredients', 'view')
  @ApiOperation({ summary: 'List daily ingredient purchases' })
  ingredients(
    @Query('purchaseDate') purchaseDate?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.ap.listIngredients(purchaseDate, branchId);
  }

  @Get('daily-ingredients/:id')
  @RequirePermission('ap_ingredients', 'view')
  @ApiOperation({ summary: 'Get a daily ingredient purchase' })
  ingredient(@Param('id') id: string) {
    return this.ap.getIngredient(id);
  }

  @Post('daily-ingredients')
  @RequirePermission('ap_ingredients', 'create')
  @ApiOperation({ summary: 'Record a daily ingredient purchase' })
  createIngredient(@Body() dto: CreateDailyIngredientDto) {
    return this.ap.createIngredient(dto);
  }

  @Patch('daily-ingredients/:id')
  @RequirePermission('ap_ingredients', 'edit')
  @ApiOperation({ summary: 'Update a daily ingredient purchase' })
  updateIngredient(
    @Param('id') id: string,
    @Body() dto: UpdateDailyIngredientDto,
  ) {
    return this.ap.updateIngredient(id, dto);
  }

  @Get('petty-cash')
  @RequirePermission('ap_petty_cash', 'view')
  @ApiOperation({ summary: 'List petty cash records' })
  pettyCash(@Query('branchId') branchId?: string) {
    return this.ap.listPettyCash(branchId);
  }

  @Post('petty-cash')
  @RequirePermission('ap_petty_cash', 'create')
  @ApiOperation({ summary: 'Record petty cash' })
  createPettyCash(
    @Body() dto: CreatePettyCashDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ap.createPettyCash(dto, user.employeeId ?? user.sub);
  }

  @Get('setup')
  @RequirePermission('ap_setup', 'view')
  @ApiOperation({ summary: 'Get accounts-payable setup' })
  setup() {
    return this.ap.getSetup();
  }

  @Patch('setup')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({ summary: 'Update accounts-payable setup' })
  updateSetup(@Body() dto: UpdateApSetupDto) {
    return this.ap.updateSetup(dto);
  }

  @Get('funds')
  @RequirePermission('ap_setup', 'view')
  @ApiOperation({
    summary: 'List A/P funds',
    description:
      'Bank and petty-cash funds used by the payment ledger and direct petty cash. Optional `active` and `kind` filters. Requires `ap_setup:view`.',
  })
  funds(@Query('active') active?: string, @Query('kind') kind?: string) {
    return this.ap.listFunds(active, kind);
  }

  @Get('funds/:id')
  @RequirePermission('ap_setup', 'view')
  @ApiOperation({
    summary: 'Get A/P fund',
    description: 'Requires `ap_setup:view`.',
  })
  fund(@Param('id') id: string) {
    return this.ap.getFund(id);
  }

  @Post('funds')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({
    summary: 'Create A/P fund',
    description:
      'Creates a bank or petty-cash fund with opening balance. Requires `ap_setup:create`.',
  })
  createFund(@Body() dto: CreateApFundDto) {
    return this.ap.createFund(dto);
  }

  @Patch('funds/:id')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({
    summary: 'Update A/P fund',
    description: 'Requires `ap_setup:edit`.',
  })
  updateFund(@Param('id') id: string, @Body() dto: UpdateApFundDto) {
    return this.ap.updateFund(id, dto);
  }

  @Delete('funds/:id')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({
    summary: 'Deactivate A/P fund',
    description:
      'Soft-deletes the fund (`active=false`) so payment history stays intact. Requires `ap_setup:edit`.',
  })
  deleteFund(@Param('id') id: string) {
    return this.ap.deleteFund(id);
  }

  @Get('suppliers')
  @RequirePermission('ap_setup', 'view')
  @ApiOperation({ summary: 'List A/P suppliers' })
  suppliers(@Query('active') active?: string) {
    return this.ap.listSuppliers(active);
  }

  @Post('suppliers')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({ summary: 'Create A/P supplier' })
  createSupplier(@Body() dto: CreateApSupplierDto) {
    return this.ap.createSupplier(dto);
  }

  @Patch('suppliers/:id')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({ summary: 'Update A/P supplier' })
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateApSupplierDto) {
    return this.ap.updateSupplier(id, dto);
  }

  @Delete('suppliers/:id')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({ summary: 'Deactivate A/P supplier' })
  deleteSupplier(@Param('id') id: string) {
    return this.ap.deleteSupplier(id);
  }

  @Get('fx-rates')
  @RequirePermission('ap_setup', 'view')
  @ApiOperation({ summary: 'List A/P FX rates (newest first)' })
  fxRates() {
    return this.ap.listFxRates();
  }

  @Post('fx-rates')
  @RequirePermission('ap_setup', 'manage_settings')
  @ApiOperation({ summary: 'Record a new KHR-per-USD FX rate' })
  createFxRate(
    @Body() dto: CreateApFxRateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ap.createFxRate(dto, user.employeeId ?? user.sub);
  }
}
