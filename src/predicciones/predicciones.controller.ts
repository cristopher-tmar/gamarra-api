import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RolUsuario } from '../generated/prisma/enums';
import { ConsultarResumenDto } from './dto/consultar-resumen.dto';
import {
  PrediccionesService,
} from './predicciones.service';

/**
 * Analítica global de la plataforma: incluye
 * eventos de todas las tiendas, por eso es
 * exclusiva del administrador.
 */
@ApiTags('predicciones')
@ApiBearerAuth()
@Controller('predicciones')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
export class PrediccionesController {
  constructor(
    private readonly prediccionesService:
      PrediccionesService,
  ) {}

  @Get('resumen')
  @ApiOperation({
    summary:
      'Obtener el resumen predictivo de interés comercial (administrador)',
    description:
      'Calcula rankings globales de productos y categorías mediante las señales de comportamiento registradas. Requiere rol ADMINISTRADOR.',
  })
  @ApiOkResponse({
    description:
      'Resumen predictivo calculado correctamente',
  })
  @ApiBadRequestResponse({
    description:
      'La cantidad de días no es válida (entero entre 1 y 365)',
  })
  @ApiUnauthorizedResponse({
    description:
      'No se proporcionó un token válido',
  })
  @ApiForbiddenResponse({
    description:
      'El usuario no tiene rol ADMINISTRADOR',
  })
  obtenerResumen(
    @Query()
    consultarResumenDto: ConsultarResumenDto,
  ) {
    return this.prediccionesService
      .calcularResumen(
        consultarResumenDto.dias,
      );
  }
}
