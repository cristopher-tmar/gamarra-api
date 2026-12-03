import {
  Module,
} from '@nestjs/common';

import {
  AuthModule,
} from '../auth/auth.module';
import {
  PrismaModule,
} from '../prisma/prisma.module';
import {
  PrediccionesController,
} from './predicciones.controller';
import {
  PrediccionesService,
} from './predicciones.service';

@Module({
  imports: [
    AuthModule,
    PrismaModule,
  ],
  controllers: [
    PrediccionesController,
  ],
  providers: [
    PrediccionesService,
  ],
  exports: [
    PrediccionesService,
  ],
})
export class PrediccionesModule {}