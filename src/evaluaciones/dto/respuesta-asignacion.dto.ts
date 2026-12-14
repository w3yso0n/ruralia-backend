import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { EstadoCuota } from '../utils/ritmo-cuota';

const ESTADOS_CUOTA = [
  'CUMPLIDA',
  'AL_DIA',
  'ATRASADA',
  'INCUMPLIDA',
  'SIN_EJECUCION',
  'EN_CURSO',
];

export class UsuarioAsignacionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  nombreCompleto: string;

  @ApiPropertyOptional()
  correo?: string;
}

export class RespuestaAsignacionMetaDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  metaId: string;

  @ApiProperty()
  metaNombre: string;

  @ApiProperty()
  unidadMedida: string;

  @ApiPropertyOptional()
  metaPeriodoId?: string | null;

  @ApiPropertyOptional()
  anio?: number | null;

  @ApiPropertyOptional()
  mes?: number | null;

  @ApiProperty({ type: UsuarioAsignacionDto })
  usuario: UsuarioAsignacionDto;

  @ApiProperty()
  cantidadAsignada: number;

  @ApiProperty()
  ejecutado: number;

  @ApiProperty()
  cumplimientoPorcentaje: number;

  @ApiProperty()
  conteoJornadas: number;

  @ApiProperty()
  beneficiariosAtendidos: number;

  @ApiProperty({
    description: 'Jornadas de la meta enviadas y esperando aprobación',
  })
  enRevision: number;

  @ApiPropertyOptional({
    description:
      'Cuánto debería llevar a la fecha de corte para cumplir a tiempo (null si no hay fechas)',
    nullable: true,
  })
  esperadoAlCorte: number | null;

  @ApiProperty({ enum: ESTADOS_CUOTA })
  estado: EstadoCuota;

  @ApiPropertyOptional()
  notas?: string | null;
}

export class SugerenciaRepartoDto {
  @ApiProperty({ type: UsuarioAsignacionDto })
  usuario: UsuarioAsignacionDto;

  @ApiProperty({ description: 'Jornadas ya registradas en esta meta' })
  conteoJornadas: number;

  @ApiProperty({ description: 'Propuesta equitativa editable' })
  cantidadSugerida: number;
}

export class CuotaPersonaDto {
  @ApiProperty()
  metaNombre: string;

  @ApiProperty()
  cantidad: number;

  @ApiProperty({ description: 'Aprobado' })
  ejecutado: number;

  @ApiProperty()
  enRevision: number;

  @ApiPropertyOptional({ nullable: true })
  esperadoAlCorte: number | null;

  @ApiProperty({ enum: ESTADOS_CUOTA })
  estado: EstadoCuota;

  @ApiProperty({
    description: 'true: cuota del mes; false: de todo el proyecto',
  })
  delMes: boolean;
}

export class ProductividadPersonaDto {
  @ApiProperty()
  usuarioId: string;

  @ApiProperty()
  nombreCompleto: string;

  @ApiProperty()
  cantidadAsignada: number;

  @ApiProperty()
  ejecutado: number;

  @ApiProperty({
    description:
      'Promedio del cumplimiento de cada cuota (cada meta pesa igual, sin importar su unidad)',
  })
  cumplimientoPorcentaje: number;

  @ApiProperty({ description: 'Cuotas personales evaluadas en el periodo' })
  cuotasAsignadas: number;

  @ApiProperty({
    description:
      'Índice 0–100: cumplimiento, jornadas, beneficiarios, cobertura y evidencias',
  })
  indiceEficiencia: number;

  @ApiProperty()
  conteoJornadas: number;

  @ApiProperty()
  jornadasAprobadas: number;

  @ApiProperty({ description: 'Enviadas y esperando aprobación' })
  jornadasEnRevision: number;

  @ApiProperty()
  jornadasConEvidencia: number;

  @ApiProperty()
  formulariosEnviados: number;

  @ApiProperty({
    description:
      'Veces que su trabajo de campo (jornada/formulario/evidencia) fue rechazado en revisión',
  })
  rechazosRevision: number;

  @ApiProperty()
  beneficiariosAtendidos: number;

  @ApiProperty()
  veredasCubiertas: number;

  @ApiProperty({ description: 'Beneficiarios / jornadas del periodo' })
  promedioBeneficiariosPorJornada: number;

  @ApiProperty({ description: 'Unidades ejecutadas / jornadas' })
  ritmoEjecucion: number;

  @ApiPropertyOptional({
    description:
      'Suma de lo que debería llevar hoy en sus cuotas para cumplirlas a tiempo',
    nullable: true,
  })
  esperadoAlCorte: number | null;

  @ApiPropertyOptional({
    enum: ESTADOS_CUOTA,
    nullable: true,
    description: 'Peor estado entre sus cuotas; null si no tiene cuotas',
  })
  estadoCuotas: EstadoCuota | null;

  @ApiPropertyOptional({
    enum: ['MES', 'PROYECTO', 'MIXTA'],
    nullable: true,
    description:
      'MES: cuotas del mes; PROYECTO: cuotas para toda la vigencia; MIXTA: de ambas',
  })
  tipoCuotas: 'MES' | 'PROYECTO' | 'MIXTA' | null;

  @ApiProperty({
    type: 'array',
    description: 'Cada cuota evaluada en el periodo, con su meta',
  })
  cuotas: CuotaPersonaDto[];

  @ApiPropertyOptional()
  proyectoId?: string;

  @ApiPropertyOptional()
  proyectoNombre?: string;
}

export class MesCuotaDto {
  @ApiProperty()
  anio: number;

  @ApiProperty()
  mes: number;

  @ApiProperty()
  cantidad: number;
}

/** Meta dividida por meses donde la persona tiene cuota en otros meses, no en el consultado. */
export class CuotaOtrosMesesDto {
  @ApiProperty()
  metaId: string;

  @ApiProperty()
  metaNombre: string;

  @ApiProperty()
  unidadMedida: string;

  @ApiProperty({ type: [MesCuotaDto] })
  meses: MesCuotaDto[];
}

export class ProductividadUsuarioDetalleDto {
  @ApiProperty({ type: UsuarioAsignacionDto })
  usuario: UsuarioAsignacionDto;

  @ApiProperty({ type: [RespuestaAsignacionMetaDto] })
  asignaciones: RespuestaAsignacionMetaDto[];

  @ApiProperty()
  totalAsignado: number;

  @ApiProperty()
  totalEjecutado: number;

  @ApiProperty()
  cumplimientoPromedio: number;

  @ApiProperty()
  conteoJornadas: number;

  @ApiProperty()
  beneficiariosAtendidos: number;

  @ApiProperty()
  veredasCubiertas: number;

  @ApiProperty({
    description:
      'Veces rechazado en revisión (jornada, formulario/documento o evidencia)',
  })
  rechazosRevision: number;

  @ApiProperty({ type: [CuotaOtrosMesesDto] })
  cuotasEnOtrosMeses: CuotaOtrosMesesDto[];
}

/** Desviaciones vs planeación (base para fallos / incumplimientos del mes). */
export class DesviacionMetaDto {
  @ApiProperty()
  metaId: string;

  @ApiProperty()
  metaNombre: string;

  @ApiProperty()
  unidadMedida: string;

  @ApiPropertyOptional()
  proyectoId?: string;

  @ApiPropertyOptional()
  proyectoNombre?: string;

  @ApiProperty()
  cantidadAsignada: number;

  @ApiProperty()
  ejecutado: number;

  @ApiProperty()
  cumplimientoPorcentaje: number;

  @ApiProperty({
    description: 'true si no hubo ejecución con cuota > 0',
  })
  sinEjecucion: boolean;

  @ApiProperty({
    description: 'true si el periodo terminó sin llegar a la cuota',
  })
  incumplida: boolean;

  @ApiProperty({ enum: ESTADOS_CUOTA })
  estado: EstadoCuota;

  @ApiPropertyOptional({ nullable: true })
  esperadoAlCorte: number | null;
}

export class ResumenDesviacionesDto {
  @ApiProperty({ type: UsuarioAsignacionDto })
  usuario: UsuarioAsignacionDto;

  @ApiProperty()
  anio: number;

  @ApiProperty()
  mes: number;

  @ApiProperty()
  metasConCuota: number;

  @ApiProperty({ description: 'Cuotas con ejecutado = 0' })
  fallosSinEjecucion: number;

  @ApiProperty({ description: 'Cuotas con cumplimiento < 100%' })
  incumplimientos: number;

  @ApiProperty({ type: [DesviacionMetaDto] })
  detalle: DesviacionMetaDto[];
}

/** Trabajo de coordinación en el periodo: no se evalúa por jornadas hechas. */
export class MetricasCoordinadorDto {
  @ApiProperty()
  usuarioId: string;

  @ApiProperty()
  nombreCompleto: string;

  @ApiProperty({
    description: 'Rol con el que aparece (el de mayor jerarquía)',
  })
  rol: string;

  @ApiProperty({
    description: 'Jornadas del mes que creó y asignó a un técnico',
  })
  jornadasAsignadas: number;

  @ApiProperty({ description: 'Jornadas que aprobó en el mes' })
  jornadasAprobadas: number;

  @ApiProperty({ description: 'Veces que devolvió una jornada a corrección' })
  jornadasDevueltas: number;
}

export class PersonaCampoDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  nombreCompleto: string;

  @ApiPropertyOptional()
  correo?: string;

  @ApiProperty({ description: 'Rol de campo: Técnico o Socioempresarial' })
  rol: string;

  @ApiProperty({
    description:
      'Jornadas en la meta consultada (0 si no se pidió meta o no tiene)',
  })
  conteoJornadas: number;
}

export class MesResumenCuotaDto {
  @ApiProperty()
  anio: number;

  @ApiProperty()
  mes: number;

  @ApiProperty()
  cantidad: number;

  @ApiProperty({ description: 'Aprobado de la meta en ese mes' })
  ejecutado: number;
}

/** Meta dividida por meses: total de cada persona = suma de sus cuotas mensuales. */
export class ResumenCuotasMesesDto {
  @ApiProperty({ type: UsuarioAsignacionDto })
  usuario: UsuarioAsignacionDto;

  @ApiProperty({ type: [MesResumenCuotaDto] })
  meses: MesResumenCuotaDto[];

  @ApiProperty()
  cantidadTotal: number;

  @ApiProperty({ description: 'Aprobado en los meses donde tiene cuota' })
  ejecutado: number;
}
