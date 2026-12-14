import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class FiltrosMetricasDto {
  @ApiPropertyOptional({
    description: 'Vacío: todos los proyectos activos visibles',
  })
  @IsOptional()
  @IsUUID('4')
  proyectoId?: string;

  @ApiPropertyOptional({
    description: 'YYYY-MM-DD; por defecto, inicio del mes actual',
  })
  @IsOptional()
  @IsDateString()
  desde?: string;

  @ApiPropertyOptional({
    description: 'YYYY-MM-DD; por defecto, fin del mes actual',
  })
  @IsOptional()
  @IsDateString()
  hasta?: string;
}

export class FiltrosAvanceMensualDto {
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  @IsOptional()
  anio?: number;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  @IsOptional()
  mes?: number;
}
