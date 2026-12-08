import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { EstadoJornada } from '../enums/estado-jornada.enum';
import { TipoJornada } from '../enums/tipo-jornada.enum';

export class ActividadJornadaDto {
  @ApiProperty({ description: 'ID de la actividad del plan' })
  @IsUUID('4')
  actividadId: string;

  @ApiPropertyOptional({ description: 'ID de la subactividad' })
  @IsUUID('4')
  @IsOptional()
  subactividadId?: string;
}

export class CrearJornadaDto {
  @ApiProperty({ description: 'Fecha de la jornada (ISO 8601)' })
  @IsDateString()
  fecha: string;

  @ApiPropertyOptional({
    description:
      'Nombre de identificación opcional (para distinguir la jornada en listados)',
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  nombre?: string;

  @ApiPropertyOptional({ description: 'Observaciones de la jornada' })
  @IsString()
  @IsOptional()
  observaciones?: string;

  @ApiPropertyOptional({ description: 'Latitud de ubicación' })
  @IsNumber()
  @IsOptional()
  latitud?: number;

  @ApiPropertyOptional({ description: 'Longitud de ubicación' })
  @IsNumber()
  @IsOptional()
  longitud?: number;

  @ApiProperty({ description: 'ID del proyecto' })
  @IsUUID('4')
  proyectoId: string;

  @ApiPropertyOptional({
    description:
      'ID de la meta a la que aporta esta jornada (jerarquía correcta: Proyecto → Actividad → Subactividad → Proceso → Meta → Jornada)',
  })
  @IsUUID('4')
  @IsOptional()
  metaId?: string;

  @ApiPropertyOptional({
    type: [ActividadJornadaDto],
    description:
      'Actividades del plan incluidas en la jornada (modo legacy; usar metaId en lugar de esto)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ActividadJornadaDto)
  @IsOptional()
  actividades?: ActividadJornadaDto[];

  @ApiPropertyOptional({
    description:
      'ID del municipio del proyecto. Basta como lugar. Puede combinarse con una vereda.',
  })
  @IsUUID('4')
  @IsOptional()
  municipioId?: string | null;

  @ApiPropertyOptional({
    description:
      'ID de la vereda del proyecto. Opcional si se envía municipioId. Obligatorio si no hay municipio ni geocerca.',
  })
  @IsUUID('4')
  @IsOptional()
  veredaId?: string | null;

  @ApiPropertyOptional({
    description:
      'ID de una geocerca del proyecto. No se combina con municipio ni vereda.',
  })
  @IsUUID('4')
  @IsOptional()
  geocercaId?: string | null;

  @ApiPropertyOptional({
    enum: TipoJornada,
    description:
      'INDIVIDUAL (formularios de campo) o GRUPAL (lista de asistencia). Por defecto INDIVIDUAL. Si se envía plantillaFormularioId, el tipo se toma de esa plantilla.',
    default: TipoJornada.INDIVIDUAL,
  })
  @IsEnum(TipoJornada)
  @IsOptional()
  tipo?: TipoJornada;

  @ApiPropertyOptional({
    description:
      'Plantilla de formulario a usar en esta jornada (cualquier plantilla publicada). Si se omite, se usa el formulario individual o grupal asignado al proceso de la meta.',
  })
  @IsUUID('4')
  @IsOptional()
  plantillaFormularioId?: string | null;

  @ApiPropertyOptional({
    description:
      'Si true, la jornada debe aprobarse en revisión antes de contar al avance. Si false, el técnico la sube al proyecto y cuenta al confirmarse.',
    default: true,
  })
  @IsBoolean()
  @IsOptional()
  requiereRevision?: boolean;

  @ApiPropertyOptional({ description: 'ID del técnico responsable' })
  @IsUUID('4')
  @IsOptional()
  tecnicoResponsableId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'ID del técnico responsable (personal del proyecto). Se admite un único agente por jornada.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1, { message: 'Solo se puede asignar un agente por jornada' })
  @IsUUID('4', { each: true })
  @IsOptional()
  tecnicoResponsableIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Beneficiarios del proyecto. Se crea una jornada independiente por cada uno, ligadas por grupoJornadaId si hay más de uno. Obligatorio si no se envían asociaciones.',
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  beneficiarioIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Asociaciones del proyecto. Se crea una jornada independiente por cada una, ligadas por grupoJornadaId si hay más de una. Obligatorio si no se envían beneficiarios. No se combinan con beneficiarios.',
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  asociacionIds?: string[];
}

export class ActualizarJornadaDto {
  @ApiPropertyOptional({ description: 'Fecha de la jornada (ISO 8601)' })
  @IsDateString()
  @IsOptional()
  fecha?: string;

  @ApiPropertyOptional({
    description:
      'Nombre de identificación opcional (cadena vacía para quitarlo)',
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  nombre?: string;

  @ApiPropertyOptional({ description: 'Observaciones de la jornada' })
  @IsString()
  @IsOptional()
  observaciones?: string;

  @ApiPropertyOptional({ description: 'Latitud de ubicación' })
  @IsNumber()
  @IsOptional()
  latitud?: number;

  @ApiPropertyOptional({ description: 'Longitud de ubicación' })
  @IsNumber()
  @IsOptional()
  longitud?: number;

  @ApiPropertyOptional({
    type: [ActividadJornadaDto],
    description: 'Reemplaza las actividades de la jornada',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ActividadJornadaDto)
  @IsOptional()
  actividades?: ActividadJornadaDto[];

  @ApiPropertyOptional({
    description:
      'ID del municipio. Enviar null si el lugar pasa a ser solo una vereda o una geocerca.',
  })
  @IsUUID('4')
  @IsOptional()
  municipioId?: string | null;

  @ApiPropertyOptional({
    description:
      'ID de la vereda. Opcional junto al municipio. Enviar null para quitarla.',
  })
  @IsUUID('4')
  @IsOptional()
  veredaId?: string | null;

  @ApiPropertyOptional({
    description:
      'ID de una geocerca del proyecto. Enviar null si el lugar es un municipio o una vereda.',
  })
  @IsUUID('4')
  @IsOptional()
  geocercaId?: string | null;

  @ApiPropertyOptional({
    description:
      'ID de la meta a la que aporta esta jornada (necesaria para formularios en campo)',
  })
  @IsUUID('4')
  @IsOptional()
  metaId?: string;

  @ApiPropertyOptional({
    description:
      'Unidades ejecutadas en esta jornada hacia la meta (visitas, entregas, etc.)',
    minimum: 0,
  })
  @IsNumber()
  @Min(0)
  @IsOptional()
  cantidadEjecutada?: number;

  @ApiPropertyOptional({
    enum: TipoJornada,
    description: 'INDIVIDUAL o GRUPAL',
  })
  @IsEnum(TipoJornada)
  @IsOptional()
  tipo?: TipoJornada;

  @ApiPropertyOptional({
    description:
      'Plantilla concreta; envíe null para volver al formulario del proceso',
    nullable: true,
  })
  @IsUUID('4')
  @IsOptional()
  plantillaFormularioId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Reemplaza los beneficiarios de la jornada (solo de esta, no de las demás del grupo). Si se envía, la jornada debe quedar asignada a beneficiarios o a asociaciones, no a ambos ni a ninguno.',
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  beneficiarioIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Reemplaza las asociaciones de la jornada. No se combina con beneficiarios.',
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  asociacionIds?: string[];
}

export class CambiarEstadoJornadaDto {
  @ApiProperty({
    enum: EstadoJornada,
    description: 'Nuevo estado de la jornada',
  })
  @IsEnum(EstadoJornada)
  @IsNotEmpty()
  estado: EstadoJornada;
}

export class AgregarBeneficiariosDto {
  @ApiProperty({
    description: 'IDs de beneficiarios a agregar',
    type: [String],
  })
  @IsUUID('4', { each: true })
  beneficiarioIds: string[];
}

export class AgregarMiembroEquipoDto {
  @ApiProperty({ description: 'ID del usuario a agregar al equipo' })
  @IsUUID('4')
  usuarioId: string;
}

export class CambiarFechaJornadaDto {
  @ApiProperty({
    description: 'Nueva fecha de la jornada (YYYY-MM-DD)',
    example: '2026-12-02',
  })
  @IsDateString()
  fecha: string;

  @ApiProperty({
    description:
      'Por qué se cambia (p. ej. se adelantó en noviembre y se reporta en diciembre)',
  })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  motivo: string;
}
