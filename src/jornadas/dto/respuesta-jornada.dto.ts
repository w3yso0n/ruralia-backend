import { FaseFormulario } from '../../formularios/enums/fase-formulario.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import { EstadoEjecucionJornada } from '../enums/estado-ejecucion-jornada.enum';
import { EstadoJornada } from '../enums/estado-jornada.enum';
import { TipoJornada } from '../enums/tipo-jornada.enum';
import { TipoPlantilla } from '../../formularios/enums/tipo-plantilla.enum';

export class RespuestaResumenDto {
  @ApiProperty({ description: 'ID del recurso' })
  @Expose()
  id: string;

  @ApiProperty({ description: 'Nombre del recurso' })
  @Expose()
  nombre: string;

  @ApiPropertyOptional({ enum: ['ASOCIACION', 'OAM'] })
  @Expose()
  tipo?: string;
}

export class RespuestaJornadaActividadDto {
  @ApiProperty({ description: 'ID de la fila jornada-actividad' })
  @Expose()
  id: string;

  @ApiProperty({ type: RespuestaResumenDto, description: 'Actividad del plan' })
  @Expose()
  @Type(() => RespuestaResumenDto)
  actividad: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Subactividad del plan',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  subactividad?: RespuestaResumenDto;

  @ApiProperty({
    enum: EstadoEjecucionJornada,
    description: 'Estado de ejecución de esta actividad en la jornada',
  })
  @Expose()
  estadoEjecucion: EstadoEjecucionJornada;

  @ApiPropertyOptional({ description: 'Nota de completado' })
  @Expose()
  nota?: string;

  @ApiProperty({ description: 'Orden en la jornada' })
  @Expose()
  orden: number;
}

export class RespuestaMetaResumenDto {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  nombre: string;

  @ApiProperty()
  @Expose()
  unidadMedida: string;

  @ApiPropertyOptional()
  @Expose()
  procesoNombre?: string;

  @ApiPropertyOptional()
  @Expose()
  subactividadNombre?: string;

  @ApiPropertyOptional()
  @Expose()
  actividadNombre?: string;

  @ApiPropertyOptional({ description: 'Cantidad total planeada de la meta' })
  @Expose()
  cantidadTotal?: number;

  @ApiPropertyOptional({
    description:
      'Unidades ya ejecutadas (suma de cantidad_ejecutada en jornadas no canceladas)',
  })
  @Expose()
  ejecutadoTotal?: number;
}

export class PlantillaFormularioResumenDto {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  nombre: string;

  @ApiProperty({ enum: TipoPlantilla })
  @Expose()
  tipoPlantilla: TipoPlantilla;

  @ApiPropertyOptional()
  @Expose()
  version?: number;
}

export class RespuestaHermanoGrupoDto {
  @ApiProperty({ description: 'ID de la jornada hermana' })
  @Expose()
  id: string;

  @ApiProperty({
    enum: EstadoJornada,
    description: 'Estado de la jornada hermana',
  })
  @Expose()
  estado: EstadoJornada;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Técnico responsable de la jornada hermana',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  tecnicoResponsable?: RespuestaResumenDto;

  @ApiPropertyOptional({
    description: 'Estado de revisión de la jornada hermana',
  })
  @Expose()
  estadoFuncional?: string;

  @ApiPropertyOptional({
    type: [RespuestaResumenDto],
    description: 'Beneficiarios de la jornada hermana (normalmente uno)',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  beneficiarios?: RespuestaResumenDto[];
}

export class RespuestaJornadaDto {
  @ApiProperty({ description: 'ID de la jornada' })
  @Expose()
  id: string;

  @ApiProperty({
    description:
      'Fecha de la jornada (la que cuenta en métricas y filtros; puede haberla cambiado un administrador)',
  })
  @Expose()
  fecha: Date;

  @ApiPropertyOptional({
    description: 'Fecha antes del cambio hecho por un administrador',
  })
  @Expose()
  fechaOriginal?: Date | null;

  @ApiPropertyOptional({ description: 'Cuándo se cambió la fecha' })
  @Expose()
  fechaCambiadaEn?: Date | null;

  @ApiPropertyOptional({ description: 'Quién cambió la fecha' })
  @Expose()
  fechaCambiadaPorNombre?: string | null;

  @ApiPropertyOptional({ description: 'Motivo del cambio de fecha' })
  @Expose()
  motivoCambioFecha?: string | null;

  @ApiProperty({ enum: EstadoJornada, description: 'Estado de la jornada' })
  @Expose()
  estado: EstadoJornada;

  @ApiProperty({
    enum: [
      'BORRADOR',
      'CAPTURADO',
      'SINCRONIZADO',
      'EN_REVISION',
      'APROBADO',
      'RECHAZADO',
      'EN_CORRECCION',
    ],
    description: 'Estado funcional de revisión/aprobación (RF-19)',
  })
  @Expose()
  estadoFuncional: string;

  @ApiProperty({
    description:
      'Si true, requiere aprobación del supervisor antes de contar al avance de la meta',
  })
  @Expose()
  requiereRevision: boolean;

  @ApiProperty({
    enum: TipoJornada,
    description: 'INDIVIDUAL (formularios) o GRUPAL (asistencia)',
  })
  @Expose()
  tipo: TipoJornada;

  @ApiProperty({
    enum: FaseFormulario,
    description:
      'EJECUCION (plan del proyecto) o LINEA_BASE (levantamiento previo del beneficiario; no cuenta en métricas)',
  })
  @Expose()
  fase: FaseFormulario;

  @ApiPropertyOptional({
    type: PlantillaFormularioResumenDto,
    description:
      'Plantilla concreta de esta jornada; si es null se usa la del proceso',
    nullable: true,
  })
  @Expose()
  @Type(() => PlantillaFormularioResumenDto)
  plantillaFormulario?: PlantillaFormularioResumenDto | null;

  @ApiPropertyOptional({
    description: 'Nombre de identificación de la jornada',
  })
  @Expose()
  nombre?: string | null;

  @ApiPropertyOptional({ description: 'Observaciones de la jornada' })
  @Expose()
  observaciones?: string;

  @ApiPropertyOptional({
    description: 'Unidades ejecutadas en esta jornada hacia la meta',
  })
  @Expose()
  @Transform(({ value }) => (value != null ? Number(value) : undefined))
  cantidadEjecutada?: number;

  @ApiPropertyOptional({ description: 'Latitud de ubicación' })
  @Expose()
  latitud?: number;

  @ApiPropertyOptional({ description: 'Longitud de ubicación' })
  @Expose()
  longitud?: number;

  @ApiProperty({ description: 'Fecha de creación' })
  @Expose()
  creadoEn: Date;

  @ApiProperty({ description: 'Indica si fue creada en modo offline' })
  @Expose()
  esOffline: boolean;

  @ApiPropertyOptional({ description: 'Fecha de sincronización' })
  @Expose()
  sincronizadoEn?: Date;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Proyecto asociado',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  proyecto?: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: RespuestaMetaResumenDto,
    description: 'Meta a la que aporta esta jornada',
  })
  @Expose()
  @Type(() => RespuestaMetaResumenDto)
  meta?: RespuestaMetaResumenDto;

  @ApiPropertyOptional({
    type: [RespuestaJornadaActividadDto],
    description: 'Actividades incluidas en la jornada',
  })
  @Expose()
  @Type(() => RespuestaJornadaActividadDto)
  actividades?: RespuestaJornadaActividadDto[];

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Vereda asociada',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  vereda?: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Municipio asociado',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  municipio?: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Geocerca del proyecto asociada',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  geocerca?: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: RespuestaResumenDto,
    description: 'Técnico responsable',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  tecnicoResponsable?: RespuestaResumenDto;

  @ApiPropertyOptional({
    type: [RespuestaResumenDto],
    description: 'Beneficiarios asociados a la jornada (si aplica)',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  beneficiarios?: RespuestaResumenDto[];

  @ApiPropertyOptional({
    type: [RespuestaResumenDto],
    description: 'Asociaciones asociadas a la jornada (si aplica)',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  asociaciones?: RespuestaResumenDto[];

  @ApiPropertyOptional({
    type: [RespuestaResumenDto],
    description: 'Equipo de la jornada',
  })
  @Expose()
  @Type(() => RespuestaResumenDto)
  equipo?: RespuestaResumenDto[];

  @ApiPropertyOptional({
    description: 'Asistentes de jornada grupal (lista de asistencia)',
  })
  @Expose()
  asistentes?: {
    id: string;
    nombreCompleto: string;
    documento?: string | null;
    firmaDataUrl?: string | null;
    firmadoEn?: Date | null;
    orden: number;
  }[];

  @ApiPropertyOptional({ description: 'Envíos de formulario asociados' })
  @Expose()
  enviosFormulario?: unknown[];

  @ApiPropertyOptional({ description: 'Evidencias asociadas' })
  @Expose()
  evidencias?: unknown[];

  @ApiPropertyOptional({
    description:
      'ID de grupo cuando esta jornada se creó junto con otras para varios agentes',
    nullable: true,
  })
  @Expose()
  grupoJornadaId?: string | null;

  @ApiPropertyOptional({
    type: [RespuestaHermanoGrupoDto],
    description: 'Otras jornadas del mismo grupo (otros agentes)',
  })
  @Expose()
  @Type(() => RespuestaHermanoGrupoDto)
  grupo?: RespuestaHermanoGrupoDto[];
}

export class ResumenJornadaDto {
  @ApiProperty({ description: 'Cantidad de formularios' })
  @Expose()
  conteoFormularios: number;

  @ApiProperty({ description: 'Cantidad de evidencias' })
  @Expose()
  conteoEvidencias: number;

  @ApiProperty({ description: 'Cantidad de firmas' })
  @Expose()
  conteoFirmas: number;

  @ApiProperty({ description: 'Cantidad de beneficiarios atendidos' })
  @Expose()
  beneficiariosAtendidos: number;
}

export class RespuestaPaginadaJornadasDto {
  @ApiProperty({
    type: [RespuestaJornadaDto],
    description: 'Lista de jornadas',
  })
  @Expose()
  @Type(() => RespuestaJornadaDto)
  datos: RespuestaJornadaDto[];

  @ApiProperty({ description: 'Total de registros' })
  @Expose()
  total: number;

  @ApiProperty({ description: 'Página actual' })
  @Expose()
  pagina: number;

  @ApiProperty({ description: 'Cantidad de resultados por página' })
  @Expose()
  limite: number;

  @ApiProperty({ description: 'Total de páginas' })
  @Expose()
  totalPaginas: number;
}

export class RespuestaCrearJornadasDto {
  @ApiPropertyOptional({
    description:
      'ID de grupo compartido (solo cuando se crearon 2+ jornadas para varios agentes)',
    nullable: true,
  })
  @Expose()
  grupoJornadaId: string | null;

  @ApiProperty({
    type: [RespuestaJornadaDto],
    description: 'Jornadas creadas (una por agente)',
  })
  @Expose()
  @Type(() => RespuestaJornadaDto)
  jornadas: RespuestaJornadaDto[];
}
