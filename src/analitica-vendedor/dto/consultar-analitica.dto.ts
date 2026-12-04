import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export const AGRUPACIONES_SERIE = ['dia', 'semana'] as const;
export type AgrupacionSerie = (typeof AGRUPACIONES_SERIE)[number];

export const ORDENES_PRODUCTOS = [
  'vistas',
  'favoritos',
  'contactos',
  'interacciones',
  'stock',
  'nombre',
] as const;
export type OrdenProductos = (typeof ORDENES_PRODUCTOS)[number];

export const DIRECCIONES_ORDEN = ['asc', 'desc'] as const;
export type DireccionOrden = (typeof DIRECCIONES_ORDEN)[number];

/** Periodo común a los tres endpoints. */
export class ConsultarPeriodoAnaliticaDto {
  @ApiPropertyOptional({
    description:
      'Cantidad de días de calendario analizados, incluido hoy (zona horaria America/Lima)',
    type: Number,
    default: 30,
    minimum: 1,
    maximum: 365,
    example: 30,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Los días deben ser un número entero' })
  @Min(1, { message: 'Los días deben ser como mínimo 1' })
  @Max(365, { message: 'Los días no pueden ser más de 365' })
  dias: number = 30;
}

export class ConsultarSerieAnaliticaDto extends ConsultarPeriodoAnaliticaDto {
  @ApiPropertyOptional({
    description:
      'Agrupación de la serie: "dia" (un punto por día) o "semana" (semanas ISO de lunes a domingo, recortadas al periodo)',
    enum: AGRUPACIONES_SERIE,
    default: 'dia',
  })
  @IsOptional()
  @IsIn(AGRUPACIONES_SERIE, {
    message: 'La agrupación debe ser "dia" o "semana"',
  })
  agrupacion: AgrupacionSerie = 'dia';
}

export class ConsultarProductosAnaliticaDto extends ConsultarPeriodoAnaliticaDto {
  @ApiPropertyOptional({
    description: 'Número de página',
    type: Number,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'La página debe ser un número entero' })
  @Min(1, { message: 'La página debe ser como mínimo 1' })
  page: number = 1;

  @ApiPropertyOptional({
    description: 'Productos por página',
    type: Number,
    default: 10,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El límite debe ser un número entero' })
  @Min(1, { message: 'El límite debe ser como mínimo 1' })
  @Max(100, { message: 'El límite no puede ser mayor que 100' })
  limit: number = 10;

  @ApiPropertyOptional({
    description: 'Campo de ordenamiento',
    enum: ORDENES_PRODUCTOS,
    default: 'vistas',
  })
  @IsOptional()
  @IsIn(ORDENES_PRODUCTOS, {
    message:
      'El orden debe ser vistas, favoritos, contactos, interacciones, stock o nombre',
  })
  orden: OrdenProductos = 'vistas';

  @ApiPropertyOptional({
    description: 'Dirección del ordenamiento',
    enum: DIRECCIONES_ORDEN,
    default: 'desc',
  })
  @IsOptional()
  @IsIn(DIRECCIONES_ORDEN, {
    message: 'La dirección debe ser "asc" o "desc"',
  })
  direccion: DireccionOrden = 'desc';
}
