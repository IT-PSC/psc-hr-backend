import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { hasCompanyScope } from '../../common/roles/can';
import type { JwtPayload } from '../../common/roles/types';
import { SaveChartDraftDto, UpdateChartDraftDto } from './dto/chart-draft.dto';

@ApiTags('Organization')
@ApiBearerAuth()
@Controller('org/chart-drafts')
export class ChartDraftsController {
  constructor(private readonly prisma: PrismaService) {}

  private assertDraftAccess(user: JwtPayload, action: 'create' | 'edit') {
    if (!hasCompanyScope({ ...user, employeeId: user.employeeId ?? '' }, 'organization', action)) {
      throw new ForbiddenException('Missing company-level access to organization chart drafts');
    }
  }

  private draftData(dto: SaveChartDraftDto) {
    const byId = new Map(dto.slots.map((slot) => [slot.id, slot]));
    if (byId.size !== dto.slots.length || dto.slots.filter((slot) => !slot.parentId).length !== 1) {
      throw new BadRequestException('Use unique slots and exactly one top-level slot');
    }

    for (const slot of dto.slots) {
      const visited = new Set([slot.id]);
      let parentId = slot.parentId;
      while (parentId) {
        const parent = byId.get(parentId);
        if (!parent || visited.has(parentId)) {
          throw new BadRequestException('Every reporting line must point to an existing parent without a cycle');
        }
        visited.add(parentId);
        parentId = parent.parentId;
      }
    }

    return {
      name: dto.name.trim(),
      slots: dto.slots.map(({ id, parentId, kind, title, employeeName, notes, imageUrl }) => ({
        id, parentId, kind, title: title.trim(), employeeName: employeeName.trim(), notes: notes.trim(),
        ...(imageUrl ? { imageUrl } : {}),
      })),
    };
  }

  @Get()
  @RequirePermission('organization', 'edit')
  async list(@CurrentUser() user: JwtPayload) {
    this.assertDraftAccess(user, 'edit');
    return { items: await this.prisma.orgChartDraft.findMany({
      select: { id: true, name: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    }) };
  }

  @Get(':id')
  @RequirePermission('organization', 'edit')
  async getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    this.assertDraftAccess(user, 'edit');
    const draft = await this.prisma.orgChartDraft.findUnique({ where: { id } });
    if (!draft) throw new NotFoundException('Organization chart draft not found');
    return draft;
  }

  @Post()
  @RequirePermission('organization', 'create')
  create(@CurrentUser() user: JwtPayload, @Body() dto: SaveChartDraftDto) {
    this.assertDraftAccess(user, 'create');
    return this.prisma.orgChartDraft.create({ data: this.draftData(dto) });
  }

  @Patch(':id')
  @RequirePermission('organization', 'edit')
  async update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateChartDraftDto) {
    this.assertDraftAccess(user, 'edit');
    const data = this.draftData(dto);
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.orgChartDraft.updateMany({
        where: { id, revision: dto.revision },
        data: { ...data, revision: { increment: 1 } },
      });
      if (!result.count) throw new ConflictException('This draft changed or was deleted. Reload it before saving.');
      return tx.orgChartDraft.findUniqueOrThrow({ where: { id } });
    });
  }

  @Delete(':id')
  @RequirePermission('organization', 'edit')
  async delete(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Query('revision', ParseIntPipe) revision: number) {
    this.assertDraftAccess(user, 'edit');
    const result = await this.prisma.orgChartDraft.deleteMany({ where: { id, revision } });
    if (!result.count) throw new ConflictException('This draft changed or was deleted. Reload it before deleting.');
    return { id };
  }
}
