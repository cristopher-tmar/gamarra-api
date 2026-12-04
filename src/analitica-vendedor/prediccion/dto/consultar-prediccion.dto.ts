import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export const HORIZONTES_ADMITIDOS = [7] as const;
export type HorizontePrediccion = (typeof HORIZONTES_ADMITIDOS)[number];

export const FILTROS_TENDENCIA = [
  'CRECIENTE',
  'ESTABLE',
  'DECRECIENTE',
  'DATOS_INSUFICIENTES',
] as const;
export type FiltroTendencia = (typeof FILTROS_TENDENCIA)[number];

export class ConsultarPrediccionProductoDto {
  @ApiPropertyOptional({
    description:
      'Días completos de historial usados (hasta ayer, zona horaria America/Lima)',
    type: Number,
    default: 56,
    minimum: 14,
    maximum: 180,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Los días de historial deben ser un número entero' })
  @Min(14, { message: 'Los días de historial deben ser como mínimo 14' })
  @Max(180, { message: 'Los días de historial no pueden ser más de 180' })
  diasHistorico: number = 56;

  @ApiPropertyOptional({
    description: 'Días pronosticados a partir de hoy (por ahora solo 7)',
    enum: HORIZONTES_ADMITIDOS,
    default: 7,
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn(HORIZONTES_ADMITIDOS, { message: 'El horizonte debe ser 7 días' })
  horizonte: HorizontePrediccion = 7;
}

export class ConsultarPrediccionesDto extends ConsultarPrediccionProductoDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'La página debe ser un número entero' })
  @Min(1, { message: 'La página debe ser como mínimo 1' })
  page: number = 1;

  @ApiPropertyOptional({ type: Number, default: 10, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un número entero' })
  @Min(1, { message: 'El límite debe ser como mínimo 1' })
  @Max(100, { message: 'El límite no puede ser mayor que 100' })
  limit: number = 10;

  @ApiPropertyOptional({
    description: 'Filtra por tendencia',
    enum: FILTROS_TENDENCIA,
  })
  @IsOptional()
  @IsIn(FILTROS_TENDENCIA, {
    message:
      'La tendencia debe ser CRECIENTE, ESTABLE, DECRECIENTE o DATOS_INSUFICIENTES',
  })
  tendencia?: FiltroTendencia;
}

export class ConsultarRecomendacionesDto extends ConsultarPrediccionProductoDto {
  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un número entero' })
  @Min(1, { message: 'El límite debe ser como mínimo 1' })
  @Max(100, { message: 'El límite no puede ser mayor que 100' })
  limit: number = 20;
}
