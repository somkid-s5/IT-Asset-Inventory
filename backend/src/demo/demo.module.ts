import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CredentialsModule } from '../credentials/credentials.module';
import { PrismaModule } from '../prisma/prisma.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [PrismaModule, AuthModule, CredentialsModule],
  controllers: [DemoController],
  providers: [DemoService],
})
export class DemoModule {}
