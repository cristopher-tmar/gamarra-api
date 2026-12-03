import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class ConsultarResumenDto {
  @ApiPropertyOptional({
    description:
      'Cantidad de días que se analizarán (entre 1 y 365)',
    type: Number,
    example: 30,
    default: 30,
    minimum: 1,
    maximum: 365,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({
    message:
      'Los días deben ser un número entero',
  })
  @Min(1, {
    message:
      'Los días deben ser como mínimo 1',
  })
  @Max(365, {
    message:
      'Los días no pueden ser más de 365',
  })
  dias: number = 30;
}
