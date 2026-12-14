import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EstadoFuncional } from '../common/workflow/estado-funcional.enum';
import { EstadoJornada } from '../jornadas/enums/estado-jornada.enum';
import { Jornada } from '../jornadas/entities/jornada.entity';
import { rangoMes } from '../jornadas/utils/calcular-ejecutado-meta';
import { FaseFormulario } from '../formularios/enums/fase-formulario.enum';
import {
  SituacionJornada,
  sqlSituacionJornada,
} from '../jornadas/utils/situacion-jornada';
import { EstadoProyecto } from '../proyectos/enums/estado-proyecto.enum';
import { TipoProyecto } from '../proyectos/enums/tipo-proyecto.enum';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { AlcanceTerritorialService } from '../usuarios/alcance-territorial.service';
import { fechaIso, hoyIso } from '../evaluaciones/utils/ritmo-cuota';

/** Unidades que aporta una jornada aprobada (misma regla que el avance del Plan). */
const SQL_UNIDADES = `(CASE
  WHEN j.cantidad_ejecutada IS NOT NULL THEN j.cantidad_ejecutada
  WHEN j.estado = '${EstadoJornada.COMPLETADA}' THEN 1
  ELSE 0
END)`;

/** Jornadas de ejecución (sin línea base) y no canceladas. */
const SQL_JORNADA_VALIDA = `j.fase = '${FaseFormulario.EJECUCION}' AND j.estado <> '${EstadoJornada.CANCELADA}'`;

const SQL_APROBADA = `j.estado_funcional = '${EstadoFuncional.APROBADO}'`;

export interface ConteoJornadas {
  total: number;
  /** Con trabajo de campo: todo menos planificadas. */
  realizadas: number;
  aprobadas: number;
  enRevision: number;
  /** Devueltas por el revisor y aún sin corregir. */
  enCorreccion: number;
  enCurso: number;
  planificadas: number;
}

export interface FiltroMetricas {
  proyectoId?: string;
  desde: string;
  hasta: string;
}

const CONTEO_VACIO: ConteoJornadas = {
  total: 0,
  realizadas: 0,
  aprobadas: 0,
  enRevision: 0,
  enCorreccion: 0,
  enCurso: 0,
  planificadas: 0,
};

function claveMes(anio: number, mes: number) {
  return anio * 12 + (mes - 1);
}

function desdeClave(clave: number) {
  return { anio: Math.floor(clave / 12), mes: (clave % 12) + 1 };
}

function diaUtc(iso: string): number {
  const [a, m, d] = iso.split('-').map(Number);
  return Date.UTC(a, m - 1, d) / 86_400_000;
}

/** Periodo del mismo largo justo antes del dado (para comparar). */
function periodoAnterior(desde: string, hasta: string) {
  const dias = diaUtc(hasta) - diaUtc(desde) + 1;
  const inicioActual = diaUtc(desde);
  const aIso = (d: number) =>
    new Date(d * 86_400_000).toISOString().slice(0, 10);
  // Si el periodo es un mes completo, el anterior es el mes completo previo.
  const [a, m, d] = desde.split('-').map(Number);
  const finMes = rangoMes(a, m).hasta;
  if (d === 1 && hasta === finMes) {
    const prev = desdeClave(claveMes(a, m) - 1);
    return rangoMes(prev.anio, prev.mes);
  }
  return { desde: aIso(inicioActual - dias), hasta: aIso(inicioActual - 1) };
}

@Injectable()
export class MetricasService {
  constructor(
    @InjectRepository(Jornada)
    private readonly jornadaRepository: Repository<Jornada>,
    private readonly alcanceTerritorialService: AlcanceTerritorialService,
  ) {}

  private query<T>(sql: string, params: unknown[]): Promise<T> {
    return this.jornadaRepository.manager.query<T>(sql, params);
  }

  /**
   * Proyectos a medir: el pedido (si es visible) o todos los activos que el
   * usuario puede ver.
   */
  private async proyectosDe(
    usuario: Usuario,
    proyectoId?: string,
  ): Promise<string[]> {
    if (proyectoId) {
      await this.alcanceTerritorialService.assertProyectoVisible(
        usuario,
        proyectoId,
      );
      return [proyectoId];
    }
    const visibles =
      await this.alcanceTerritorialService.idsProyectosVisibles(usuario);
    if (visibles && !visibles.length) return [];
    const filas = await this.query<Array<{ id: string }>>(
      `SELECT id FROM proyectos
        WHERE estado = $1 ${visibles ? 'AND id = ANY($2::uuid[])' : ''}`,
      visibles ? [EstadoProyecto.ACTIVO, visibles] : [EstadoProyecto.ACTIVO],
    );
    return filas.map((f) => f.id);
  }

  private async conteo(
    proyectos: string[],
    desde: string,
    hasta: string,
  ): Promise<ConteoJornadas> {
    const filas = await this.query<Array<{ situacion: string; n: string }>>(
      `SELECT ${sqlSituacionJornada('j')} AS situacion, COUNT(*) AS n
         FROM jornadas j
        WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
          AND j.fecha BETWEEN $2 AND $3
        GROUP BY 1`,
      [proyectos, desde, hasta],
    );
    return this.armarConteo(filas);
  }

  private armarConteo(
    filas: Array<{ situacion: string; n: string }>,
  ): ConteoJornadas {
    const c = { ...CONTEO_VACIO };
    for (const f of filas) {
      const n = Number(f.n);
      const situacion = f.situacion as SituacionJornada;
      c.total += n;
      if (situacion === SituacionJornada.APROBADA) c.aprobadas += n;
      else if (situacion === SituacionJornada.EN_REVISION) c.enRevision += n;
      else if (situacion === SituacionJornada.EN_CORRECCION)
        c.enCorreccion += n;
      else if (situacion === SituacionJornada.EN_CURSO) c.enCurso += n;
      else if (situacion === SituacionJornada.PLANIFICADA) c.planificadas += n;
    }
    c.realizadas = c.total - c.planificadas;
    return c;
  }

  /**
   * Jornadas del periodo por estado, comparadas con el periodo anterior, y
   * desglosadas por proyecto (dashboard general) o por subactividad (dentro
   * de un proyecto).
   */
  async jornadas(usuario: Usuario, f: FiltroMetricas) {
    const proyectos = await this.proyectosDe(usuario, f.proyectoId);
    const anterior = periodoAnterior(f.desde, f.hasta);
    if (!proyectos.length) {
      return {
        periodo: { desde: f.desde, hasta: f.hasta },
        periodoAnterior: anterior,
        actual: { ...CONTEO_VACIO },
        anterior: { ...CONTEO_VACIO },
        grupos: [],
      };
    }

    const porGrupoSql = f.proyectoId
      ? `SELECT s.id AS id, s.nombre AS nombre, ${sqlSituacionJornada('j')} AS situacion, COUNT(*) AS n
           FROM jornadas j
           JOIN metas m ON m.id = j.meta_id
           JOIN procesos pr ON pr.id = m.proceso_id
           JOIN subactividades s ON s.id = pr.subactividad_id
          WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
            AND j.fecha BETWEEN $2 AND $3
          GROUP BY 1, 2, 3`
      : `SELECT p.id AS id, p.nombre AS nombre, ${sqlSituacionJornada('j')} AS situacion, COUNT(*) AS n
           FROM jornadas j
           JOIN proyectos p ON p.id = j.proyecto_id
          WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
            AND j.fecha BETWEEN $2 AND $3
          GROUP BY 1, 2, 3`;

    const [actual, previo, porGrupo] = await Promise.all([
      this.conteo(proyectos, f.desde, f.hasta),
      this.conteo(proyectos, anterior.desde, anterior.hasta),
      this.query<
        Array<{ id: string; nombre: string; situacion: string; n: string }>
      >(porGrupoSql, [proyectos, f.desde, f.hasta]),
    ]);

    const grupos = new Map<
      string,
      { id: string; nombre: string; filas: typeof porGrupo }
    >();
    for (const fila of porGrupo) {
      const g = grupos.get(fila.id) ?? {
        id: fila.id,
        nombre: fila.nombre,
        filas: [],
      };
      g.filas.push(fila);
      grupos.set(fila.id, g);
    }

    // Dashboard general: también los proyectos activos sin jornadas en el
    // periodo, para que no "desaparezcan" de la gráfica.
    if (!f.proyectoId) {
      const faltan = proyectos.filter((id) => !grupos.has(id));
      if (faltan.length) {
        const nombres = await this.query<Array<{ id: string; nombre: string }>>(
          'SELECT id, nombre FROM proyectos WHERE id = ANY($1::uuid[])',
          [faltan],
        );
        for (const n of nombres) {
          grupos.set(n.id, { id: n.id, nombre: n.nombre, filas: [] });
        }
      }
    }

    return {
      periodo: { desde: f.desde, hasta: f.hasta },
      periodoAnterior: anterior,
      actual,
      anterior: previo,
      grupos: [...grupos.values()]
        .map((g) => ({
          id: g.id,
          nombre: g.nombre,
          ...this.armarConteo(g.filas),
        }))
        .sort((a, b) => b.total - a.total),
    };
  }

  /** Jornadas de ejecución del periodo por línea productiva (de la subactividad). */
  /**
   * Jornadas de ejecución del periodo por línea productiva y proyecto. Solo
   * proyectos agrícolas: son los únicos que manejan líneas productivas.
   */
  async lineasProductivas(usuario: Usuario, f: FiltroMetricas) {
    const proyectos = await this.proyectosDe(usuario, f.proyectoId);
    if (!proyectos.length) return [];
    const filas = await this.query<
      Array<{
        proyectoId: string;
        proyecto: string;
        linea: string | null;
        total: string;
        aprobadas: string;
      }>
    >(
      `SELECT p.id AS "proyectoId", p.nombre AS proyecto, lp.nombre AS linea,
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE ${SQL_APROBADA}) AS aprobadas
         FROM jornadas j
         JOIN proyectos p ON p.id = j.proyecto_id
         LEFT JOIN metas m ON m.id = j.meta_id
         LEFT JOIN procesos pr ON pr.id = m.proceso_id
         LEFT JOIN subactividades s ON s.id = pr.subactividad_id
         LEFT JOIN lineas_productivas lp ON lp.id = s.linea_productiva_id
        WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
          AND p.tipo = $4
          AND j.fecha BETWEEN $2 AND $3
        GROUP BY p.id, p.nombre, lp.nombre
        ORDER BY 4 DESC`,
      [proyectos, f.desde, f.hasta, TipoProyecto.AGRICOLA],
    );
    return filas.map((r) => ({
      proyectoId: r.proyectoId,
      proyecto: r.proyecto,
      linea: r.linea ?? 'Sin línea productiva',
      total: Number(r.total),
      aprobadas: Number(r.aprobadas),
    }));
  }

  /**
   * Ejecutado aprobado y planeado por meta y mes, más las metas con sus
   * fechas de proyecto. Base de tendencia, metas en riesgo y mes contra mes.
   */
  private async baseMetas(proyectos: string[]) {
    const [metas, planeado, aprobado] = await Promise.all([
      this.query<
        Array<{
          metaId: string;
          meta: string;
          unidad: string;
          total: string;
          proceso: string;
          subactividad: string;
          proyectoId: string;
          proyecto: string;
          inicio: Date | string | null;
          fin: Date | string | null;
        }>
      >(
        `SELECT m.id AS "metaId", m.nombre AS meta, m.unidad_medida AS unidad,
                m.cantidad_total AS total, pr.nombre AS proceso,
                s.nombre AS subactividad, p.id AS "proyectoId", p.nombre AS proyecto,
                p.fecha_inicio AS inicio, p.fecha_fin AS fin
           FROM metas m
           JOIN procesos pr ON pr.id = m.proceso_id
           JOIN subactividades s ON s.id = pr.subactividad_id
           JOIN actividades a ON a.id = s.actividad_id
           JOIN proyectos p ON p.id = a.proyecto_id
          WHERE p.id = ANY($1::uuid[])
            AND m.esta_activo AND pr.esta_activo AND s.esta_activo AND a.esta_activo
          ORDER BY a.orden, s.orden, pr.orden, m.orden`,
        [proyectos],
      ),
      this.query<
        Array<{ metaId: string; anio: number; mes: number; cantidad: string }>
      >(
        `SELECT mp.meta_id AS "metaId", mp.anio, mp.mes, mp.cantidad_planeada AS cantidad
           FROM meta_periodos mp
           JOIN metas m ON m.id = mp.meta_id
           JOIN procesos pr ON pr.id = m.proceso_id
           JOIN subactividades s ON s.id = pr.subactividad_id
           JOIN actividades a ON a.id = s.actividad_id
          WHERE a.proyecto_id = ANY($1::uuid[])`,
        [proyectos],
      ),
      this.query<
        Array<{ metaId: string; anio: number; mes: number; total: string }>
      >(
        `SELECT j.meta_id AS "metaId",
                EXTRACT(YEAR FROM j.fecha)::int AS anio,
                EXTRACT(MONTH FROM j.fecha)::int AS mes,
                SUM(${SQL_UNIDADES}) AS total
           FROM jornadas j
          WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
            AND ${SQL_APROBADA} AND j.meta_id IS NOT NULL
          GROUP BY 1, 2, 3`,
        [proyectos],
      ),
    ]);

    const plan = new Map<string, Map<number, number>>();
    for (const p of planeado) {
      const m = plan.get(p.metaId) ?? new Map<number, number>();
      m.set(claveMes(Number(p.anio), Number(p.mes)), Number(p.cantidad));
      plan.set(p.metaId, m);
    }
    const real = new Map<string, Map<number, number>>();
    for (const r of aprobado) {
      const m = real.get(r.metaId) ?? new Map<number, number>();
      m.set(claveMes(Number(r.anio), Number(r.mes)), Number(r.total));
      real.set(r.metaId, m);
    }
    return { metas, plan, real };
  }

  /**
   * Lo que debería llevar una meta a un día: con desglose mensual, lo
   * planeado de los meses ya cerrados más la parte proporcional del mes en
   * curso; sin desglose, la parte proporcional de la vigencia del proyecto.
   */
  private esperadoAl(
    dia: string,
    total: number,
    planMeta: Map<number, number> | undefined,
    inicio: string | null,
    fin: string | null,
  ): number | null {
    const [a, m, d] = dia.split('-').map(Number);
    const actual = claveMes(a, m);
    if (planMeta?.size) {
      let suma = 0;
      for (const [k, v] of planMeta) {
        if (k < actual) suma += v;
        else if (k === actual) {
          const dias = Number(rangoMes(a, m).hasta.slice(8, 10));
          suma += (v * d) / dias;
        }
      }
      // Si el desglose suma más que la meta, no se exige más que la meta.
      return Math.min(Math.floor(suma), total);
    }
    if (!inicio || !fin || fin < inicio) return null;
    const totalDias = diaUtc(fin) - diaUtc(inicio) + 1;
    const pasados = Math.min(
      Math.max(diaUtc(dia) - diaUtc(inicio) + 1, 0),
      totalDias,
    );
    return Math.floor((total * pasados) / totalDias);
  }

  /**
   * Por mes: lo planeado (desglose mensual) contra lo aprobado, y sus
   * acumulados. Es la gráfica de tendencias ("debería llevar" vs "lleva").
   */
  async tendencia(usuario: Usuario, proyectoId?: string) {
    const proyectos = await this.proyectosDe(usuario, proyectoId);
    if (!proyectos.length) return { meses: [] };
    const { plan, real } = await this.baseMetas(proyectos);

    const planMes = new Map<number, number>();
    const realMes = new Map<number, number>();
    for (const m of plan.values())
      for (const [k, v] of m) planMes.set(k, (planMes.get(k) ?? 0) + v);
    for (const m of real.values())
      for (const [k, v] of m) realMes.set(k, (realMes.get(k) ?? 0) + v);

    const [ha, hm] = hoyIso().split('-').map(Number);
    const hoy = claveMes(ha, hm);
    const claves = [...planMes.keys(), ...realMes.keys()];
    if (!claves.length) return { meses: [] };
    // Hasta 18 meses: del primero con datos (o 17 antes del último) al último.
    const ultimo = Math.max(...claves);
    const primero = Math.max(Math.min(...claves), ultimo - 17);

    let planAcum = 0;
    let realAcum = 0;
    // Lo anterior a la ventana también suma al acumulado.
    for (const [k, v] of planMes) if (k < primero) planAcum += v;
    for (const [k, v] of realMes) if (k < primero) realAcum += v;

    const meses: Array<{
      anio: number;
      mes: number;
      planeado: number;
      aprobado: number | null;
      planeadoAcumulado: number;
      aprobadoAcumulado: number | null;
    }> = [];
    for (let k = primero; k <= ultimo; k++) {
      const { anio, mes } = desdeClave(k);
      const p = planMes.get(k) ?? 0;
      const r = realMes.get(k) ?? 0;
      planAcum += p;
      realAcum += r;
      const futuro = k > hoy;
      meses.push({
        anio,
        mes,
        planeado: p,
        aprobado: futuro ? null : r,
        planeadoAcumulado: planAcum,
        aprobadoAcumulado: futuro ? null : realAcum,
      });
    }
    return { meses };
  }

  /**
   * Metas por ritmo: cuánto deberían llevar hoy contra cuánto llevan, y a
   * este ritmo (promedio de los últimos 3 meses) en qué mes se cumplirían.
   */
  async metasRiesgo(usuario: Usuario, proyectoId?: string) {
    const proyectos = await this.proyectosDe(usuario, proyectoId);
    if (!proyectos.length) return [];
    const { metas, plan, real } = await this.baseMetas(proyectos);
    const hoy = hoyIso();
    const [ha, hm, hd] = hoy.split('-').map(Number);
    const kHoy = claveMes(ha, hm);
    const diasMes = Number(rangoMes(ha, hm).hasta.slice(8, 10));

    return metas
      .map((m) => {
        const total = Number(m.total);
        const realMeta = real.get(m.metaId) ?? new Map<number, number>();
        const planMeta = plan.get(m.metaId);
        const inicio = fechaIso(m.inicio);
        const fin = fechaIso(m.fin);
        let lleva = 0;
        for (const v of realMeta.values()) lleva += v;
        const esperado = this.esperadoAl(hoy, total, planMeta, inicio, fin);

        // Ritmo: aprobado de los 2 meses cerrados anteriores más el mes en
        // curso, entre los meses transcurridos (el actual cuenta en fracción).
        const ventana =
          (realMeta.get(kHoy - 2) ?? 0) +
          (realMeta.get(kHoy - 1) ?? 0) +
          (realMeta.get(kHoy) ?? 0);
        const ritmoMensual = ventana / (2 + hd / diasMes);

        let proyeccion: { anio: number; mes: number } | null = null;
        if (lleva >= total) proyeccion = null;
        else if (ritmoMensual > 0) {
          const faltan = total - lleva;
          const mesesMas = Math.ceil(
            faltan / ritmoMensual - (1 - hd / diasMes),
          );
          // Más de 3 años a este ritmo: se informa como "no se cumple".
          if (mesesMas <= 36) {
            proyeccion = desdeClave(kHoy + Math.max(mesesMas, 0));
          }
        }
        const kFin = fin
          ? claveMes(Number(fin.slice(0, 4)), Number(fin.slice(5, 7)))
          : null;
        const cumpleATiempo =
          lleva >= total
            ? true
            : proyeccion && kFin != null
              ? claveMes(proyeccion.anio, proyeccion.mes) <= kFin
              : kFin == null
                ? null
                : false;

        const estado =
          lleva >= total
            ? 'CUMPLIDA'
            : esperado != null && lleva < esperado
              ? 'EN_RIESGO'
              : 'AL_DIA';

        // Serie para la gráfica: desde el primer mes con plan o ejecución
        // (o inicio del proyecto) hasta el fin del proyecto o la proyección.
        const clavesDatos = [...realMeta.keys(), ...(planMeta?.keys() ?? [])];
        const kInicio = inicio
          ? claveMes(Number(inicio.slice(0, 4)), Number(inicio.slice(5, 7)))
          : null;
        const desdeK = Math.max(
          Math.min(...clavesDatos, kInicio ?? kHoy, kHoy),
          kHoy - 17,
        );
        const hastaK = Math.min(
          Math.max(
            kHoy,
            kFin ?? kHoy,
            proyeccion ? claveMes(proyeccion.anio, proyeccion.mes) : kHoy,
          ),
          kHoy + 18,
        );
        const serie: Array<{
          anio: number;
          mes: number;
          real: number | null;
          esperado: number | null;
          proyectado: number | null;
        }> = [];
        let acum = 0;
        for (const [k, v] of realMeta) if (k < desdeK) acum += v;
        for (let k = desdeK; k <= hastaK; k++) {
          const { anio, mes } = desdeClave(k);
          if (k <= kHoy) acum += realMeta.get(k) ?? 0;
          const finDeMes = rangoMes(anio, mes).hasta;
          const esperadoMes = this.esperadoAl(
            k === kHoy ? hoy : finDeMes,
            total,
            planMeta,
            inicio,
            fin,
          );
          const proyectado =
            k >= kHoy && ritmoMensual > 0 && lleva < total
              ? Math.min(
                  Math.round(
                    lleva +
                      ritmoMensual * (k - kHoy + (1 - hd / diasMes)) -
                      (k === kHoy ? ritmoMensual * (1 - hd / diasMes) : 0),
                  ),
                  total,
                )
              : null;
          serie.push({
            anio,
            mes,
            real: k <= kHoy ? acum : null,
            esperado: esperadoMes,
            proyectado,
          });
        }

        return {
          metaId: m.metaId,
          meta: m.meta,
          proceso: m.proceso,
          subactividad: m.subactividad,
          proyectoId: m.proyectoId,
          proyecto: m.proyecto,
          unidad: m.unidad,
          total,
          lleva,
          esperado,
          ritmoMensual: Math.round(ritmoMensual * 10) / 10,
          proyeccion,
          cumpleATiempo,
          finProyecto: fin,
          estado,
          serie,
        };
      })
      .sort((a, b) => {
        const brecha = (x: typeof a) =>
          x.esperado != null && x.total > 0
            ? (x.esperado - x.lleva) / x.total
            : -1;
        return brecha(b) - brecha(a);
      });
  }

  /**
   * Avance mes contra mes por meta: lo aprobado en el mes elegido y en el
   * anterior, y el acumulado hasta el fin del mes elegido.
   */
  async avanceMensual(
    usuario: Usuario,
    proyectoId: string,
    anio: number,
    mes: number,
  ) {
    const proyectos = await this.proyectosDe(usuario, proyectoId);
    const { metas, real } = await this.baseMetas(proyectos);
    const k = claveMes(anio, mes);
    const anterior = desdeClave(k - 1);
    return {
      anio,
      mes,
      anterior,
      filas: metas.map((m) => {
        const r = real.get(m.metaId) ?? new Map<number, number>();
        let acumulado = 0;
        let acumuladoAnterior = 0;
        for (const [kk, v] of r) {
          if (kk <= k) acumulado += v;
          if (kk <= k - 1) acumuladoAnterior += v;
        }
        return {
          metaId: m.metaId,
          subactividad: m.subactividad,
          proceso: m.proceso,
          meta: m.meta,
          unidad: m.unidad,
          total: Number(m.total),
          mes: r.get(k) ?? 0,
          mesAnterior: r.get(k - 1) ?? 0,
          acumulado,
          acumuladoAnterior,
        };
      }),
    };
  }

  /**
   * Territorio de un proyecto: jornadas del periodo con ubicación GPS y
   * visitas por municipio (el del beneficiario: el de la jornada es el del
   * proyecto y no distingue municipios).
   */
  async territorio(usuario: Usuario, f: FiltroMetricas) {
    const proyectos = await this.proyectosDe(usuario, f.proyectoId);
    if (!proyectos.length) {
      return { total: 0, conUbicacion: 0, puntos: [], porMunicipio: [] };
    }
    const params = [proyectos, f.desde, f.hasta];
    const [puntos, total, porMunicipio] = await Promise.all([
      this.query<
        Array<{
          id: string;
          latitud: string;
          longitud: string;
          situacion: string;
          fecha: string;
          tecnico: string | null;
          beneficiario: string | null;
          meta: string | null;
          proyectoId: string;
          proyecto: string;
        }>
      >(
        `SELECT j.id, j.latitud, j.longitud, ${sqlSituacionJornada('j')} AS situacion,
                to_char(j.fecha, 'YYYY-MM-DD') AS fecha, u.nombre_completo AS tecnico,
                (SELECT TRIM(b.nombres || ' ' || b.apellidos) FROM jornada_beneficiarios jb
                   JOIN beneficiarios b ON b.id = jb.beneficiario_id
                  WHERE jb.jornada_id = j.id LIMIT 1) AS beneficiario,
                m.nombre AS meta, p.id AS "proyectoId", p.nombre AS proyecto
           FROM jornadas j
           JOIN proyectos p ON p.id = j.proyecto_id
           LEFT JOIN usuarios u ON u.id = j.tecnico_responsable_id
           LEFT JOIN metas m ON m.id = j.meta_id
          WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
            AND j.fecha BETWEEN $2 AND $3
            AND j.latitud IS NOT NULL AND j.longitud IS NOT NULL
            AND j.latitud <> 0 AND j.longitud <> 0
          LIMIT 3000`,
        params,
      ),
      this.query<Array<{ n: string }>>(
        `SELECT COUNT(*) AS n FROM jornadas j
          WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
            AND j.fecha BETWEEN $2 AND $3`,
        params,
      ),
      this.query<
        Array<{ municipio: string | null; total: string; aprobadas: string }>
      >(
        `SELECT x.municipio, COUNT(*) AS total,
                COUNT(*) FILTER (WHERE x.aprobada) AS aprobadas
           FROM (
             SELECT j.id,
                    ${SQL_APROBADA} AS aprobada,
                    (SELECT NULLIF(TRIM(b.municipio), '')
                       FROM jornada_beneficiarios jb
                       JOIN beneficiarios b ON b.id = jb.beneficiario_id
                      WHERE jb.jornada_id = j.id
                      ORDER BY b.municipio NULLS LAST LIMIT 1) AS municipio
               FROM jornadas j
              WHERE j.proyecto_id = ANY($1::uuid[]) AND ${SQL_JORNADA_VALIDA}
                AND j.fecha BETWEEN $2 AND $3
           ) x
          GROUP BY 1
          ORDER BY 2 DESC`,
        params,
      ),
    ]);

    return {
      total: Number(total[0]?.n ?? 0),
      conUbicacion: puntos.length,
      puntos: puntos.map((p) => ({
        id: p.id,
        latitud: Number(p.latitud),
        longitud: Number(p.longitud),
        situacion: p.situacion,
        fecha: p.fecha,
        tecnico: p.tecnico,
        beneficiario: p.beneficiario,
        meta: p.meta,
        proyectoId: p.proyectoId,
        proyecto: p.proyecto,
      })),
      porMunicipio: porMunicipio.map((m) => ({
        municipio: m.municipio ?? 'Sin municipio',
        total: Number(m.total),
        aprobadas: Number(m.aprobadas),
      })),
    };
  }
}
