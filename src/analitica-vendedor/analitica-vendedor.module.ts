import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AnaliticaVendedorController } from './analitica-vendedor.controller';
import { AnaliticaVendedorService } from './analitica-vendedor.service';
import { PrediccionVendedorController } from './prediccion/prediccion-vendedor.controller';
import { PrediccionVendedorService } from './prediccion/prediccion-vendedor.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [AnaliticaVendedorController, PrediccionVendedorController],
  providers: [AnaliticaVendedorService, PrediccionVendedorService],
})
export class AnaliticaVendedorModule {}
