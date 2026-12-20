import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Get,
  Inject,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminGuard, StudentGuard, type Verified } from './access.js';
import { standings } from './score.js';

export function sharedName(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === 'string' && !/[@\p{Cc}\p{Bidi_Control}]/u.test(value)) {
    const name = value.trim().replace(/\s+/gu, ' ');
    if (
      name.length >= 2 &&
      name.length <= 40 &&
      /[\p{L}\p{N}\p{S}]/u.test(name)
    )
      return name;
  }
  throw new BadRequestException(
    'Choose a profile name with 2–40 characters and no email address.',
  );
}

@Controller('community/leaderboard')
@UseGuards(StudentGuard)
export class StudentBoard {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  @Get() read(@Req() req: Verified) {
    return standings(this.db, req.account.user.id);
  }
  @Patch() async update(
    @Req() req: Verified,
    @Body() body: { joined?: unknown; displayName?: unknown },
  ) {
    const id = req.account.user.id;
    const { joined, displayName } = body ?? {};
    if (typeof joined === 'boolean' && displayName === undefined) {
      await this.db.user.update({
        where: { id },
        data: joined
          ? { rankOptIn: true }
          : { rankOptIn: false, rankDisplayName: null },
        select: { id: true },
      });
    } else if (joined === undefined && displayName !== undefined) {
      const rankDisplayName = sharedName(displayName);
      if (
        rankDisplayName &&
        !(await this.db.communitySettings.findUnique({ where: { id: 1 } }))
          ?.enabled
      )
        throw new ConflictException('Leaderboard is paused.');
      const updated = await this.db.user.updateMany({
        where: { id, role: 'STUDENT', rankOptIn: true, suspendedAt: null },
        data: { rankDisplayName },
      });
      if (!updated.count)
        throw new ConflictException(
          'Join the leaderboard before sharing a name.',
        );
    } else throw new BadRequestException();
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
