import { EstadoFuncional } from '../../common/workflow/estado-funcional.enum';
import { EstadoJornada } from '../enums/estado-jornada.enum';

/**
 * Situación de una jornada para filtrar y contar en la vista de Jornadas y en
 * el Plan. Une los dos ejes que existen en la entidad (estado operativo y
 * estado de revisión) en categorías excluyentes, evaluadas en este orden:
 *
 * - CANCELADA: estado CANCELADA.
 * - APROBADA: revisión APROBADO (incluye las que no requieren revisión y se
 *   subieron al proyecto). Es lo que cuenta para el avance de la meta.
 * - EN_REVISION: enviada y esperando aprobación.
 * - EN_CORRECCION: rechazada o en corrección por el técnico.
 * - PLANIFICADA: programada, sin trabajo de campo todavía.
 * - EN_CURSO: el técnico ya la empezó o terminó en campo, pero no la ha enviado.
 */
export enum SituacionJornada {
  PLANIFICADA = 'PLANIFICADA',
  EN_CURSO = 'EN_CURSO',
  EN_REVISION = 'EN_REVISION',
  EN_CORRECCION = 'EN_CORRECCION',
  APROBADA = 'APROBADA',
  CANCELADA = 'CANCELADA',
}

/** Expresión SQL con la situación de la jornada del alias dado. */
export function sqlSituacionJornada(alias: string): string {
  return `(CASE
    WHEN ${alias}.estado = '${EstadoJornada.CANCELADA}' THEN '${SituacionJornada.CANCELADA}'
    WHEN ${alias}.estado_funcional = '${EstadoFuncional.APROBADO}' THEN '${SituacionJornada.APROBADA}'
    WHEN ${alias}.estado_funcional = '${EstadoFuncional.EN_REVISION}' THEN '${SituacionJornada.EN_REVISION}'
    WHEN ${alias}.estado_funcional IN ('${EstadoFuncional.RECHAZADO}', '${EstadoFuncional.EN_CORRECCION}') THEN '${SituacionJornada.EN_CORRECCION}'
    WHEN ${alias}.estado = '${EstadoJornada.PLANIFICADA}' THEN '${SituacionJornada.PLANIFICADA}'
    ELSE '${SituacionJornada.EN_CURSO}'
  END)`;
}

/** Misma regla en memoria, para armar la respuesta de cada jornada. */
export function situacionDeJornada(j: {
  estado: EstadoJornada;
  estadoFuncional: EstadoFuncional;
}): SituacionJornada {
  if (j.estado === EstadoJornada.CANCELADA) return SituacionJornada.CANCELADA;
  if (j.estadoFuncional === EstadoFuncional.APROBADO)
    return SituacionJornada.APROBADA;
  if (j.estadoFuncional === EstadoFuncional.EN_REVISION)
    return SituacionJornada.EN_REVISION;
  if (
    j.estadoFuncional === EstadoFuncional.RECHAZADO ||
    j.estadoFuncional === EstadoFuncional.EN_CORRECCION
  )
    return SituacionJornada.EN_CORRECCION;
  if (j.estado === EstadoJornada.PLANIFICADA)
    return SituacionJornada.PLANIFICADA;
  return SituacionJornada.EN_CURSO;
}
