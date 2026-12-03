import {
  Body,
  Controller,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  OptionalJwtAuthGuard,
} from '../auth/guards/optional-jwt-auth.guard';
import type {
  OptionalAuthenticatedRequest,
} from '../auth/guards/optional-jwt-auth.guard';
import {
  RegistrarEventoDto,
} from './dto/registrar-evento.dto';
import {
  EventosComportamientoService,
} from './eventos-comportamiento.service';

@ApiTags('eventos-comportamiento')
@ApiBearerAuth()
@Controller('eventos-comportamiento')
@UseGuards(OptionalJwtAuthGuard)
export class EventosComportamientoController {
  constructor(
    private readonly eventosService:
      EventosComportamientoService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      'Registrar un evento de comportamiento',
    description:
      'Registra interacciones de visitantes anónimos o usuarios autenticados. El token Bearer es opcional.',
  })
  @ApiCreatedResponse({
    description:
      'Evento registrado correctamente',
  })
  @ApiOkResponse({
    description:
      'Vista duplicada dentro de 30 minutos: no se crea otro evento (registrado: false, duplicado: true)',
  })
  @ApiBadRequestResponse({
    description:
      'El evento no tiene el contexto requerido',
  })
  @ApiUnauthorizedResponse({
    description:
      'Se proporcionó un token inválido o expirado',
  })
  async registrar(
    @Body()
    registrarEventoDto:
      RegistrarEventoDto,
    @Req()
    request:
      OptionalAuthenticatedRequest,
    @Res({ passthrough: true })
    response: Response,
  ) {
    const resultado =
      await this.eventosService.registrar(
        registrarEventoDto,
        request.usuario?.sub,
      );

    // Vista repetida dentro de la ventana: respuesta
    // idempotente (200) sin crear otro evento.
    if (resultado.duplicado) {
      response.status(HttpStatus.OK);
    }

    return resultado;
  }
}