import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminGuard, StudentGuard, type Verified } from './access.js';

const fields = {
  id: true,
  title: true,
  body: true,
  alt: true,
  startsAt: true,
  endsAt: true,
  maxViews: true,
  archived: true,
  revision: true,
} as const;
const active = (now: Date) => ({
  archived: false,
  startsAt: { lte: now },
  OR: [{ endsAt: null }, { endsAt: { gt: now } }],
});
export function text(value: unknown, max: number) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    value.includes('\0')
  )
    throw new BadRequestException('Check your text and its length.');
  return value.trim();
}
function date(v: unknown) {
  if (
    typeof v !== 'string' ||
    !v.endsWith('Z') ||
    !Number.isFinite(Date.parse(v))
  )
    throw new BadRequestException('Choose a valid date.');
  return new Date(v);
}
function imageData(v: unknown) {
  if (v === null || v === undefined) return v as null | undefined;
  const match =
    typeof v === 'string' &&
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  if (match) {
    const bytes = Buffer.from(match[2], 'base64');
    const header = bytes.subarray(0, 12).toString('hex');
    const valid = {
      png: header.startsWith('89504e470d0a1a0a'),
      jpeg: header.startsWith('ffd8ff'),
      webp: header.startsWith('52494646') && header.endsWith('57454250'),
    };
    if (
      valid[match[1]] &&
      bytes.length <= 512000 &&
      bytes.toString('base64') === match[2]
    )
      return String(v);
  }
  throw new BadRequestException(
    'Choose a JPEG, PNG or WebP image up to 500 KB.',
  );
}
export function announcement(input: Record<string, unknown>, previous = false) {
  const startsAt = date(input?.startsAt),
    endsAt = input.endsAt === null ? null : date(input.endsAt);
  if (endsAt && endsAt <= startsAt)
    throw new BadRequestException('End must follow start.');
  const maxViews = input.maxViews;
  if (
    maxViews !== null &&
    (typeof maxViews !== 'number' ||
      !Number.isInteger(maxViews) ||
      maxViews < 1 ||
      maxViews > 100)
  )
    throw new BadRequestException('Choose 1 to 100 logins.');
  const image = imageData(input.image);
  return {
    title: text(input.title, 120),
    body: text(input.body, 3000),
    startsAt,
    endsAt,
    maxViews: maxViews as number | null,
    image,
    alt: (image === undefined ? previous : !!image) ? text(input.alt, 200) : '',
  };
}
async function sendImage(
  db: PrismaService,
  id: string,
  res: Response,
  admin = false,
) {
  const item = await db.announcement.findFirst({
    where: { id, ...(admin ? {} : active(new Date())) },
    select: { image: true },
  });
  if (!item?.image) throw new NotFoundException();
  const [type, data] = item.image.split(';base64,');
  res
    .set('X-Content-Type-Options', 'nosniff')
    .type(type.slice(5))
    .send(Buffer.from(data, 'base64'));
}

@Controller('admin/announcements')
@UseGuards(AdminGuard)
export class AdminAnnouncements {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  @Get() list() {
    return this.db.announcement.findMany({
      select: fields,
      orderBy: { startsAt: 'desc' },
    });
  }
  @Get(':id/image') image(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    return sendImage(this.db, id, res, true);
  }
  @Post() create(@Req() req: Verified, @Body() body: Record<string, unknown>) {
    return this.save(req, body);
  }
  @Patch(':id') edit(
    @Req() req: Verified,
    @Body() body: Record<string, unknown>,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.save(req, body, id);
  }
  private save(req: Verified, body: Record<string, unknown>, id?: string) {
    return this.db.$transaction(async (tx) => {
      const prev = id
        ? await tx.announcement.findUnique({ where: { id }, select: fields })
        : null;
      if (id && (!prev || prev.revision !== body?.revision))
        throw new ConflictException(
          'Announcement changed. Refresh before editing.',
        );
      const toggle = typeof body?.archived === 'boolean';
      const item = prev
        ? await tx.announcement
            .update({
              where: { id, revision: prev.revision },
              data: {
                ...(toggle
                  ? { archived: body.archived as boolean }
                  : announcement(body, !!prev.alt)),
                revision: { increment: 1 },
              },
              select: fields,
            })
            .catch((e) => {
              if (e.code === 'P2025') throw new ConflictException();
              throw e;
            })
        : await tx.announcement.create({
            data: announcement(body),
            select: fields,
          });
      const action = !prev
        ? 'Created'
        : toggle
          ? item.archived
            ? 'Archived'
            : 'Restored'
          : 'Edited';
      await tx.adminEvent.create({
        data: {
          actorId: req.account.user.id,
          type: 'settings.changed',
          kind: 'announcement',
          targetId: item.id,
          label: item.title,
          description: action + ' announcement',
        },
      });
      return item;
    });
  }
}

@Controller('community/announcements')
@UseGuards(StudentGuard)
export class StudentAnnouncements {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  @Get(':id/image') image(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    return sendImage(this.db, id, res);
  }
  @Get() async history(@Req() req: Verified) {
    const userId = req.account.user.id;
    const rows = await this.db.announcement.findMany({
      where: active(new Date()),
      select: {
        ...fields,
        receipts: { where: { userId }, select: { acknowledged: true } },
      },
      orderBy: { startsAt: 'desc' },
    });
    return rows.map(({ receipts, ...item }) => ({
      ...item,
      acknowledged: !!receipts[0]?.acknowledged,
    }));
  }
  @Post('arrival') arrival(@Req() req: Verified) {
    const {
      sessionId,
      user: { id: userId },
      createdAt,
    } = req.account;
    return this.db.$transaction(async (tx) => {
      // Serialize simultaneous sign-ins, including tabs using different sessions.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const claimed = await tx.session.updateMany({
        where: { id: sessionId, userId, announcementsChecked: false },
        data: { announcementsChecked: true },
      });
      if (!claimed.count) return [];
      const rows = await tx.announcement.findMany({
        where: { ...active(new Date()), startsAt: { lte: createdAt } },
        select: { ...fields, receipts: { where: { userId } } },
        orderBy: { startsAt: 'desc' },
      });
      const result = [];
      for (const { receipts, ...item } of rows) {
        const receipt = receipts[0];
        if (
          receipt?.acknowledged ||
          (item.maxViews !== null && (receipt?.views ?? 0) >= item.maxViews)
        )
          continue;
        const key = { announcementId: item.id, userId };
        await tx.announcementReceipt.upsert({
          where: { announcementId_userId: key },
          create: { ...key, views: 1 },
          update: { views: { increment: 1 } },
        });
        result.push({ ...item, acknowledged: false });
      }
      return result;
    });
  }
  @Post(':id/acknowledge') async acknowledge(
    @Req() req: Verified,
    @Param('id', ParseUUIDPipe) announcementId: string,
  ) {
    const key = { announcementId, userId: req.account.user.id };
    if (
      !(await this.db.announcement.findFirst({
        where: { id: announcementId, ...active(new Date()) },
        select: { id: true },
      }))
    )
      throw new NotFoundException();
    return this.db.announcementReceipt.upsert({
      where: { announcementId_userId: key },
      create: { ...key, acknowledged: true },
      update: { acknowledged: true },
      select: { acknowledged: true },
    });
  }
}
