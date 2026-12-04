import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AnaliticaVendedorController } from './analitica-vendedor.controller';
import { AnaliticaVendedorService } from './analitica-vendedor.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [AnaliticaVendedorController],
  providers: [AnaliticaVendedorService],
})
export class AnaliticaVendedorModule {}
