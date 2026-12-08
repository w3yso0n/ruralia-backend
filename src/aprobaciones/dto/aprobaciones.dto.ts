import { FaseFormulario } from '../../formularios/enums/fase-formulario.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { EntidadRevisable } from '../../common/workflow/entidad-revisable.enum';
import { EstadoFuncional } from '../../common/workflow/estado-funcional.enum';
import { CategoriaRechazo } from '../enums/categoria-rechazo.enum';

export class EnviarRevisionDto {
  @ApiPropertyOptional({ description: 'Motivo u observación al enviar' })
  @IsOptional()
  @IsString()
  notas?: string;
}

export class AprobarDto {
  @ApiProperty({ enum: EntidadRevisable })
  @IsEnum(EntidadRevisable)
  entityType: EntidadRevisable;

  @ApiProperty()
  @IsUUID()
  entityId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  documentVersionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class RechazarDto {
  @ApiProperty({ enum: EntidadRevisable })
  @IsEnum(EntidadRevisable)
  entityType: EntidadRevisable;

  @ApiProperty()
  @IsUUID()
  entityId: string;

  @ApiProperty({ enum: CategoriaRechazo })
  @IsEnum(CategoriaRechazo)
  category: CategoriaRechazo;

  @ApiProperty({ description: 'Motivo del rechazo' })
  @IsString()
  @MinLength(3)
  reason: string;

  @ApiProperty({ description: 'Corrección solicitada (obligatoria)' })
  @IsString()
  @MinLength(3)
  requestedCorrection: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  evidenceId?: string;
}

export class ReenviarRevisionDto {
  @ApiProperty({ description: 'Motivo de la corrección realizada' })
  @IsString()
  @MinLength(3)
  changeReason: string;
}

export class ReasignarPasoDto {
  @ApiPropertyOptional({
    description:
      'Persona concreta. Quien tiene proyectos.editar puede ponerse a sí mismo y luego aprobar, si no es el técnico ni aprobó otro nivel.',
  })
  @IsOptional()
  @IsUUID()
  usuarioId?: string;

  @ApiPropertyOptional({
    description: 'Rol con al menos un candidato elegible',
  })
  @IsOptional()
  @IsUUID()
  rolId?: string;
}

export class NivelAprobacionEntradaDto {
  @ApiProperty({ minimum: 1, maximum: 4 })
  @IsInt()
  @Min(1)
  @Max(4)
  orden: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  usuarioId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  rolId?: string;
}

export class GuardarNivelesAprobacionDto {
  @ApiProperty({ type: [NivelAprobacionEntradaDto] })
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => NivelAprobacionEntradaDto)
  niveles: NivelAprobacionEntradaDto[];
}

export class FiltrosBandejaDto {
  @ApiPropertyOptional({
    enum: FaseFormulario,
    description: 'EJECUCION o LINEA_BASE. Sin valor: ambas.',
  })
  @IsOptional()
  @IsEnum(FaseFormulario)
  fase?: FaseFormulario;

  @ApiPropertyOptional({ enum: EstadoFuncional })
  @IsOptional()
  @IsEnum(EstadoFuncional)
  estadoFuncional?: EstadoFuncional;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  proyectoId?: string;

  @ApiPropertyOptional({
    description: 'tecnico | supervisor | coordinacion',
  })
  @IsOptional()
  @IsString()
  vista?: 'tecnico' | 'supervisor' | 'coordinacion';

  @ApiPropertyOptional({ description: 'Número de página', default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  pagina?: number;

  @ApiPropertyOptional({
    description: 'Cantidad de jornadas por página',
    default: 30,
    maximum: 100,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limite?: number;
}
