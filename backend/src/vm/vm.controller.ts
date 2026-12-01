import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role, VmLifecycleState } from '../generated/prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { SaveVmDraftDto } from './dto/save-vm-draft.dto';
import { SaveVmSourceDto } from './dto/save-vm-source.dto';
import { TestVmSourceConnectionDto } from './dto/test-vm-source-connection.dto';
import { VmService } from './vm.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/vm')
export class VmController {
  constructor(private readonly vmService: VmService) {}

  @Get('sources')
  findSources() {
    return this.vmService.findSources();
  }

  @Get('sources/:id')
  findSource(@Param('id') id: string) {
    return this.vmService.findSource(id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('sources')
  createSource(
    @Body() dto: SaveVmSourceDto,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.createSource(dto, req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Patch('sources/:id')
  updateSource(
    @Param('id') id: string,
    @Body() dto: SaveVmSourceDto,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.updateSource(id, dto, req.user.id);
  }

  @Roles(Role.ADMIN)
  @Patch('sources/:id/archive')
  archiveSource(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.archiveSource(id, req.user.id);
  }
  @Roles(Role.ADMIN)
  @Patch('sources/:id/restore')
  restoreSource(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.restoreSource(id, req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('sources/sync-all')
  syncAllSources(@Request() req: { user: { id: string } }) {
    return this.vmService.syncAllSources(req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('sources/test-connection')
  testSourceConnection(@Body() dto: TestVmSourceConnectionDto) {
    return this.vmService.testSourceConnection(dto);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('sources/:id/sync')
  syncSource(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.syncSource(id, req.user.id);
  }

  @Get('discoveries')
  findDiscoveries(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('view') view?: string,
    @Query('state') state?: string,
    @Query('environment') environment?: string,
    @Query('sourceId') sourceId?: string,
    @Query('source') source?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    return this.vmService.findDiscoveries(page, limit, {
      q,
      view,
      state,
      environment,
      sourceId: sourceId ?? source,
      sortBy,
      sortDir,
    });
  }

  @Get('data-quality/summary')
  getDataQualitySummary() {
    return this.vmService.getDataQualitySummary();
  }

  @Get('discoveries/:id')
  findDiscovery(@Param('id') id: string) {
    return this.vmService.findDiscovery(id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Patch('discoveries/:id')
  updateDiscovery(
    @Param('id') id: string,
    @Body() dto: SaveVmDraftDto,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.updateDiscovery(id, dto, req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('discoveries/:id/promote')
  promoteDiscovery(
    @Param('id') id: string,
    @Body() dto: SaveVmDraftDto,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.promoteDiscovery(id, dto, req.user.id);
  }

  @Roles(Role.ADMIN)
  @Post('discoveries/:id/archive')
  archiveDiscovery(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.archiveDiscovery(id, req.user.id);
  }

  @Get('inventory')
  findInventory(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('view') view?: string,
    @Query('lifecycle') lifecycle?: string,
    @Query('environment') environment?: string,
    @Query('sourceId') sourceId?: string,
    @Query('source') source?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    return this.vmService.findInventory(page, limit, {
      q,
      view,
      lifecycle,
      environment,
      sourceId: sourceId ?? source,
      includeArchived: includeArchived === 'true',
      sortBy,
      sortDir,
    });
  }

  @Get('inventory/:id')
  findInventoryById(@Param('id') id: string) {
    return this.vmService.findInventoryById(id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Patch('inventory/:id')
  updateInventory(
    @Param('id') id: string,
    @Body() dto: SaveVmDraftDto,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.updateInventory(id, dto, req.user.id);
  }

  @Roles(Role.ADMIN)
  @Post('inventory/:id/archive')
  archiveInventory(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
    @Body('lifecycleState') lifecycleState?: VmLifecycleState,
  ) {
    return this.vmService.archiveInventory(id, req.user.id, lifecycleState);
  }

  @Roles(Role.ADMIN)
  @Post('inventory/:id/restore')
  restoreInventory(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.restoreInventory(id, req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Get('guest-accounts/:id/reveal')
  revealGuestAccountPassword(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.revealGuestAccountPassword(id, req.user.id);
  }

  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('guest-accounts/:id/copy')
  recordGuestAccountCopy(
    @Param('id') id: string,
    @Request() req: { user: { id: string } },
  ) {
    return this.vmService.recordGuestAccountCopy(id, req.user.id);
  }
}
