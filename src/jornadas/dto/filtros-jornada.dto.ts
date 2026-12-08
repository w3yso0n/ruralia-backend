import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EstadoJornada } from '../enums/estado-jornada.enum';
import { SituacionJornada } from '../utils/situacion-jornada';

/** Acepta `a,b` o `a&a` en el query string y siempre entrega un arreglo. */
function aLista({ value }: { value: unknown }): unknown {
  const lista: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const limpia = lista
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean);
  return limpia.length ? limpia : undefined;
}

export class FiltrosJornadaDto {
  @ApiPropertyOptional({
    enum: ['EJECUCION', 'LINEA_BASE', 'TODAS'],
    description:
      'Fase de las jornadas. Por defecto EJECUCION: la línea base se consulta aparte (pestaña Línea base) o con TODAS (lista del técnico).',
    default: 'EJECUCION',
  })
  @IsIn(['EJECUCION', 'LINEA_BASE', 'TODAS'])
  @IsOptional()
  fase?: 'EJECUCION' | 'LINEA_BASE' | 'TODAS';

  @ApiPropertyOptional({ description: 'Filtrar por proyecto' })
  @IsUUID('4')
  @IsOptional()
  proyectoId?: string;

  @ApiPropertyOptional({ description: 'Filtrar por actividad' })
  @IsUUID('4')
  @IsOptional()
  actividadId?: string;

  @ApiPropertyOptional({
    description:
      'Filtrar por subactividad (por la meta de la jornada o por la subactividad vinculada)',
  })
  @IsUUID('4')
  @IsOptional()
  subactividadId?: string;

  @ApiPropertyOptional({ description: 'Filtrar por proceso (vía la meta)' })
  @IsUUID('4')
  @IsOptional()
  procesoId?: string;

  @ApiPropertyOptional({
    enum: SituacionJornada,
    isArray: true,
    description:
      'Situaciones a incluir, separadas por coma (PLANIFICADA, EN_CURSO, EN_REVISION, EN_CORRECCION, APROBADA, CANCELADA)',
  })
  @Transform(aLista)
  @IsArray()
  @IsEnum(SituacionJornada, { each: true })
  @IsOptional()
  situaciones?: SituacionJornada[];

  @ApiPropertyOptional({
    description:
      'Texto libre: nombre de la jornada, agente, meta, lugar o beneficiario',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  busqueda?: string;

  @ApiPropertyOptional({ description: 'Filtrar por usuario' })
  @IsUUID('4')
  @IsOptional()
  usuarioId?: string;

  @ApiPropertyOptional({
    enum: EstadoJornada,
    description: 'Filtrar por estado',
  })
  @IsEnum(EstadoJornada)
  @IsOptional()
  estado?: EstadoJornada;

  @ApiPropertyOptional({ description: 'Fecha inicial del rango (ISO 8601)' })
  @IsDateString()
  @IsOptional()
  fechaDesde?: string;

  @ApiPropertyOptional({ description: 'Fecha final del rango (ISO 8601)' })
  @IsDateString()
  @IsOptional()
  fechaHasta?: string;

  @ApiPropertyOptional({
    description: 'Número de página',
    default: 1,
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  pagina?: number = 1;

  @ApiPropertyOptional({
    description: 'Cantidad de resultados por página',
    default: 10,
    minimum: 1,
    maximum: 100,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limite?: number = 10;
}
