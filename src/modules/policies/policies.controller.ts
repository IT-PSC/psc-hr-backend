import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import type { UploadedMulterFile } from '../files/files.service';
import { CreatePolicyDto, UpdatePolicyDto } from './dto/policy.dto';
import { PoliciesService } from './policies.service';

function parseCategory(value?: string) {
  if (value === undefined || value === 'policy') return 'policy';
  if (value === 'legal') return 'legal';
  throw new BadRequestException('Invalid document category');
}

function asBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

const policyFileInterceptor = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  defParamCharset: 'utf8',
});

@ApiTags('Workplace')
@ApiBearerAuth()
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @RequirePermission('policies', 'view')
  @ApiOperation({ summary: 'List policies' })
  list(@CurrentUser() user: JwtPayload, @Query('category') category?: string) {
    return this.policies.list(user, parseCategory(category));
  }

  @Post()
  @RequirePermission('policies', 'create')
  @UseInterceptors(policyFileInterceptor)
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['title', 'file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        title: { type: 'string' },
        titleKm: { type: 'string' },
        version: { type: 'string' },
        target: { type: 'string' },
        published: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({ summary: 'Create policy document with a PDF or Word file' })
  create(
    @Body() dto: CreatePolicyDto,
    @CurrentUser() user: JwtPayload,
    @UploadedFile() file: UploadedMulterFile,
    @Query('category') category?: string,
  ) {
    return this.policies.create(
      { ...dto, published: asBoolean(dto.published) ?? false },
      user,
      parseCategory(category),
      file,
    );
  }

  @Post(':id/file')
  @RequirePermission('policies', 'edit')
  @UseInterceptors(policyFileInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Replace the policy PDF or Word file' })
  replaceFile(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @UploadedFile() file: UploadedMulterFile,
    @Query('category') category?: string,
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.policies.replaceFile(id, user, parseCategory(category), file);
  }

  @Get(':id/file')
  @RequirePermission('policies', 'view')
  @ApiOperation({ summary: 'Open or download the policy file' })
  async download(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
    @Query('category') category?: string,
  ) {
    const { stream, mimeType, fileName } = await this.policies.openFile(
      id,
      user,
      parseCategory(category),
    );
    const inline = mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
    const safeName = fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    stream.pipe(res);
  }

  @Patch(':id')
  @RequirePermission('policies', 'edit')
  @ApiOperation({ summary: 'Update policy document' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
    @CurrentUser() user: JwtPayload,
    @Query('category') category?: string,
  ) {
    return this.policies.update(id, dto, user, parseCategory(category));
  }

  @Post(':id/acknowledge')
  @RequirePermission('policies', 'view')
  @ApiOperation({ summary: 'Acknowledge a published policy' })
  acknowledge(@Param('id') id: string, @CurrentUser() user: JwtPayload, @Query('category') category?: string) {
    return this.policies.acknowledge(id, user, parseCategory(category));
  }
}
