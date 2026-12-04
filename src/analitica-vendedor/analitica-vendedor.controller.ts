import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  type AuthenticatedRequest,
  JwtAuthGuard,
} from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RolUsuario } from '../generated/prisma/enums';
import { AnaliticaVendedorService } from './analitica-vendedor.service';
import {
  ConsultarPeriodoAnaliticaDto,
  ConsultarProductosAnaliticaDto,
  ConsultarSerieAnaliticaDto,
} from './dto/consultar-analitica.dto';

/**
 * Analítica histórica y descriptiva del
 * comerciante autenticado. Solo considera los
 * productos de sus propias tiendas; el alcance
 * sale del JWT, no de parámetros de la solicitud.
 */
@ApiTags('analitica-vendedor')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'No se proporcionó un token válido' })
@ApiForbiddenResponse({ description: 'El usuario no tiene rol COMERCIANTE' })
@ApiBadRequestResponse({ description: 'Algún parámetro no es válido' })
@Controller('vendedor/analitica')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.COMERCIANTE)
export class AnaliticaVendedorController {
  constructor(private readonly analiticaService: AnaliticaVendedorService) {}

  @Get('resumen')
  @ApiOperation({
    summary: 'Resumen del periodo y comparación con el periodo anterior',
    description:
      'Vistas, favoritos, contactos por WhatsApp, selecciones desde búsquedas e interacciones de los productos del comerciante, comparados con los días inmediatamente anteriores de igual duración.',
  })
  @ApiOkResponse({ description: 'Resumen calculado correctamente' })
  resumen(
    @Query() consulta: ConsultarPeriodoAnaliticaDto,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.analiticaService.resumen(request.usuario.sub, consulta.dias);
  }

  @Get('serie')
  @ApiOperation({
    summary: 'Serie temporal por día o semana',
    description:
      'Un punto por día (o semana ISO) del periodo, en orden ascendente y con ceros en los periodos sin eventos.',
  })
  @ApiOkResponse({ description: 'Serie calculada correctamente' })
  serie(
    @Query() consulta: ConsultarSerieAnaliticaDto,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.analiticaService.serie(
      request.usuario.sub,
      consulta.dias,
      consulta.agrupacion,
    );
  }

  @Get('productos')
  @ApiOperation({
    summary: 'Rendimiento por producto (paginado)',
    description:
      'Productos del comerciante con sus métricas del periodo; los productos sin eventos aparecen con 0.',
  })
  @ApiOkResponse({ description: 'Productos calculados correctamente' })
  productos(
    @Query() consulta: ConsultarProductosAnaliticaDto,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.analiticaService.productos(request.usuario.sub, consulta);
  }
}
