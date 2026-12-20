import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminGuard, StudentGuard, type Verified } from './access.js';
import { standings } from './score.js';

@Controller('community/leaderboard')
@UseGuards(StudentGuard)
export class StudentBoard {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  @Get() read(@Req() req: Verified) {
    return standings(this.db, req.account.user.id);
  }
  @Patch() async join(@Req() req: Verified, @Body('joined') joined: unknown) {
    if (typeof joined !== 'boolean') throw new BadRequestException();
    await this.db.user.update({
      where: { id: req.account.user.id },
      data: { rankOptIn: joined },
      select: { id: true },
    });
    return this.read(req);
  }
}

@Controller('admin/leaderboard')
@UseGuards(AdminGuard)
export class AdminBoard {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  @Get() read() {
    return standings(this.db);
  }
  @Patch() async toggle(
    @Req() req: Verified,
    @Body('enabled') enabled: unknown,
  ) {
    if (typeof enabled !== 'boolean') throw new BadRequestException();
    await this.db.$transaction([
      this.db.communitySettings.upsert({
        where: { id: 1 },
        create: { id: 1, enabled },
        update: { enabled },
      }),
      this.db.adminEvent.create({
        data: {
          actorId: req.account.user.id,
          type: 'settings.changed',
          targetId: 'leaderboard',
          kind: 'settings',
          label: 'Leaderboard',
          description: enabled ? 'Enabled leaderboard' : 'Disabled leaderboard',
        },
      }),
    ]);
    return this.read();
  }
}
