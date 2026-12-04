import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  type AuthenticatedRequest,
  JwtAuthGuard,
} from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { RolUsuario } from '../../generated/prisma/enums';
import {
  ConsultarPrediccionesDto,
  ConsultarPrediccionProductoDto,
  ConsultarRecomendacionesDto,
} from './dto/consultar-prediccion.dto';
import type {
  PrediccionesVendedor,
  PrediccionProductoDetalle,
  RecomendacionesVendedor,
} from './dto/respuestas-prediccion';
import { PrediccionVendedorService } from './prediccion-vendedor.service';

/**
 * Proyección (estimación) del interés de los
 * productos del comerciante autenticado. El
 * alcance sale del JWT; un producto ajeno
 * responde 404.
 */
@ApiTags('analitica-vendedor')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'No se proporcionó un token válido' })
@ApiForbiddenResponse({ description: 'El usuario no tiene rol COMERCIANTE' })
@ApiBadRequestResponse({ description: 'Algún parámetro no es válido' })
@Controller('vendedor/analitica')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.COMERCIANTE)
export class PrediccionVendedorController {
  constructor(private readonly prediccion: PrediccionVendedorService) {}

  @Get('predicciones')
  @ApiOperation({
    summary: 'Proyección de interés por producto (próximos 7 días)',
    description:
      'Estimación con suavizamiento exponencial y tendencia lineal sobre el historial real del comerciante autenticado. Incluye evaluación retrospectiva (MAE y WAPE).',
  })
  @ApiOkResponse({ description: 'Proyección paginada' })
  predicciones(
    @Request() solicitud: AuthenticatedRequest,
    @Query() consulta: ConsultarPrediccionesDto,
  ): Promise<PrediccionesVendedor> {
    return this.prediccion.predicciones(solicitud.usuario.sub, consulta);
  }

  @Get('predicciones/:productoId')
  @ApiOperation({
    summary: 'Detalle de la proyección de un producto propio',
  })
  @ApiNotFoundResponse({
    description: 'El producto no existe o no pertenece al comerciante',
  })
  prediccionProducto(
    @Request() solicitud: AuthenticatedRequest,
    @Param(
      'productoId',
      new ParseIntPipe({
        exceptionFactory: () =>
          new BadRequestException(
            'El id del producto debe ser un número entero',
          ),
      }),
    )
    productoId: number,
    @Query() consulta: ConsultarPrediccionProductoDto,
  ): Promise<PrediccionProductoDetalle> {
    return this.prediccion.prediccionProducto(
      solicitud.usuario.sub,
      productoId,
      consulta.diasHistorico,
      consulta.horizonte,
    );
  }

  @Get('recomendaciones')
  @ApiOperation({
    summary: 'Recomendaciones priorizadas y explicables',
    description:
      'Reglas transparentes sobre la proyección, el stock actual y las interacciones observadas. Cada recomendación incluye motivo, evidencia, periodo, horizonte y limitación.',
  })
  recomendaciones(
    @Request() solicitud: AuthenticatedRequest,
    @Query() consulta: ConsultarRecomendacionesDto,
  ): Promise<RecomendacionesVendedor> {
    return this.prediccion.recomendaciones(solicitud.usuario.sub, consulta);
  }
}
