import { AdminController } from './community/admin.controller.js';
import {
  AdminAnnouncements,
  StudentAnnouncements,
} from './community/announcements.controller.js';
import { AdminBoard, StudentBoard } from './community/board.controller.js';
import { LearningService } from './learning/learning.service.js';
import { LearningController } from './learning/learning.controller.js';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './auth/auth.module.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [
    AppController,
    HealthController,
    LearningController,
    AdminController,
    AdminAnnouncements,
    StudentAnnouncements,
    AdminBoard,
    StudentBoard,
  ],
  providers: [AppService, LearningService],
})
export class AppModule {}
