import { sqlSoloEjecucion } from '../jornadas/utils/fase-jornada';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Rejection } from '../aprobaciones/entities/rejection.entity';
import { Meta } from '../actividades/entities/meta.entity';
import { MetaPeriodo } from '../actividades/entities/meta-periodo.entity';
import { EstadoFuncional } from '../common/workflow/estado-funcional.enum';
import { Evidencia } from '../evidencias/entities/evidencia.entity';
import { TipoEvidencia } from '../evidencias/enums/tipo-evidencia.enum';
import { EnvioFormulario } from '../formularios/entities/envio-formulario.entity';
import { Jornada } from '../jornadas/entities/jornada.entity';
import { EstadoJornada } from '../jornadas/enums/estado-jornada.enum';
import {
  OpcionesRangoJornada,
  rangoMes,
  sumarEjecutadoPorMetaYUsuario,
  sumarEjecutadoPorUsuarioYMes,
} from '../jornadas/utils/calcular-ejecutado-meta';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { EstadoProyecto } from '../proyectos/enums/estado-proyecto.enum';
import { Usuario } from '../usuarios/entities/usuario.entity';
import {
  ETIQUETAS_ROL_SISTEMA,
  ordenJerarquiaRol,
  RolSistema,
} from '../usuarios/catalogo-permisos';
import { NivelAccesoRol } from '../usuarios/enums/nivel-acceso-rol.enum';
import { AlcanceTerritorialService } from '../usuarios/alcance-territorial.service';
import {
  FiltrosAsignacionMetaDto,
  FiltrosProductividadDto,
  UpsertAsignacionesMetaDto,
} from './dto/asignacion-meta.dto';
import {
  CuotaOtrosMesesDto,
  MetricasCoordinadorDto,
  ResumenCuotasMesesDto,
  PersonaCampoDto,
  ProductividadPersonaDto,
  ProductividadUsuarioDetalleDto,
  RespuestaAsignacionMetaDto,
  ResumenDesviacionesDto,
  SugerenciaRepartoDto,
} from './dto/respuesta-asignacion.dto';
import { AsignacionMeta } from './entities/asignacion-meta.entity';
import { generarPdfReporteEvaluaciones } from './utils/generar-pdf-evaluaciones';
import { generarPdfFichaIndividual } from './utils/generar-pdf-ficha-individual';
import {
  EstadoCuota,
  evaluarRitmoCuota,
  fechaIso,
  hoyIso,
  repartirEnEnteros,
} from './utils/ritmo-cuota';

type FechasProyecto = {
  id: string;
  fechaInicio?: Date | string | null;
  fechaFin?: Date | string | null;
};

type RolUsuario = { nombre: string; nivel: NivelAccesoRol };

/** De peor a mejor: el estado de una persona es el peor de sus cuotas. */
const PRIORIDAD_ESTADO: EstadoCuota[] = [
  'SIN_EJECUCION',
  'INCUMPLIDA',
  'ATRASADA',
  'EN_CURSO',
  'AL_DIA',
  'CUMPLIDA',
];

function peorEstado(
  a: EstadoCuota | null,
  b: EstadoCuota | null,
): EstadoCuota | null {
  if (!a) return b;
  if (!b) return a;
  return PRIORIDAD_ESTADO.indexOf(a) <= PRIORIDAD_ESTADO.indexOf(b) ? a : b;
}

/** Quien hace jornadas: todos sus roles son de "solo sus jornadas" (Técnico, Socioempresarial). */
function esPersonalDeCampo(roles: RolUsuario[] | undefined): boolean {
  return (
    !!roles?.length &&
    roles.every((r) => r.nivel === NivelAccesoRol.JORNADAS_ASIGNADAS)
  );
}

/**
 * Orden de lectura para evaluar: primero quien va peor con sus cuotas, luego
 * quien no tiene cuota; dentro de cada grupo, más jornadas primero.
 */
export function ordenarPorRitmo<
  T extends { estadoCuotas: EstadoCuota | null; conteoJornadas: number },
>(personas: T[]): T[] {
  const peso = (e: EstadoCuota | null) =>
    e ? PRIORIDAD_ESTADO.indexOf(e) : PRIORIDAD_ESTADO.length;
  return [...personas].sort(
    (a, b) =>
      peso(a.estadoCuotas) - peso(b.estadoCuotas) ||
      b.conteoJornadas - a.conteoJornadas,
  );
}

type TipoCuotas = 'MES' | 'PROYECTO' | 'MIXTA';

/** Une el tipo de dos grupos de cuotas: si difieren, es mixta. */
function unirTipoCuotas(
  a: TipoCuotas | null,
  b: TipoCuotas | null,
): TipoCuotas | null {
  if (!a) return b;
  if (!b || a === b) return a;
  return 'MIXTA';
}

function etiquetaRol(nombre: string): string {
  const sistema = ETIQUETAS_ROL_SISTEMA[nombre as RolSistema];
  if (sistema) return sistema;
  const limpio = nombre.replace(/_/g, ' ').trim().toLowerCase();
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

const NOMBRES_MES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

type MetricasAgente = {
  conteoJornadas: number;
  jornadasAprobadas: number;
  jornadasEnRevision: number;
  jornadasConEvidencia: number;
  formulariosEnviados: number;
  rechazosRevision: number;
  beneficiariosAtendidos: number;
  veredasCubiertas: number;
};

const METRICAS_AGENTE_VACIAS: MetricasAgente = {
  conteoJornadas: 0,
  jornadasAprobadas: 0,
  jornadasEnRevision: 0,
  jornadasConEvidencia: 0,
  formulariosEnviados: 0,
  rechazosRevision: 0,
  beneficiariosAtendidos: 0,
  veredasCubiertas: 0,
};

@Injectable()
export class EvaluacionesService {
  constructor(
    @InjectRepository(AsignacionMeta)
    private readonly asignacionRepository: Repository<AsignacionMeta>,
    @InjectRepository(Meta)
    private readonly metaRepository: Repository<Meta>,
    @InjectRepository(MetaPeriodo)
    private readonly periodoRepository: Repository<MetaPeriodo>,
    @InjectRepository(Proyecto)
    private readonly proyectoRepository: Repository<Proyecto>,
    @InjectRepository(Jornada)
    private readonly jornadaRepository: Repository<Jornada>,
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(Evidencia)
    private readonly evidenciaRepository: Repository<Evidencia>,
    @InjectRepository(EnvioFormulario)
    private readonly envioRepository: Repository<EnvioFormulario>,
    @InjectRepository(Rejection)
    private readonly rejectionRepository: Repository<Rejection>,
    private readonly alcanceTerritorialService: AlcanceTerritorialService,
  ) {}

  async upsertBatch(
    proyectoId: string,
    dto: UpsertAsignacionesMetaDto,
  ): Promise<RespuestaAsignacionMetaDto[]> {
    const proyecto = await this.cargarProyectoConPersonal(proyectoId);
    const meta = await this.cargarMetaDeProyecto(dto.metaId, proyectoId);

    let periodo: MetaPeriodo | null = null;
    if (dto.metaPeriodoId) {
      periodo = await this.periodoRepository.findOne({
        where: { id: dto.metaPeriodoId, meta: { id: meta.id } },
      });
      if (!periodo) {
        throw new BadRequestException(
          'El periodo no pertenece a la meta indicada',
        );
      }
    }
    if (!periodo && (await this.metasDivididasPorMes([meta.id])).size) {
      throw new BadRequestException(
        'Esta meta está dividida por meses en el Plan: asigna la cuota en cada mes. El total del proyecto es la suma de los meses.',
      );
    }

    const personalIds = new Set((proyecto.personal ?? []).map((u) => u.id));
    const usuarioIds = dto.asignaciones.map((a) => a.usuarioId);
    const usuarios = await this.usuarioRepository.find({
      where: { id: In(usuarioIds) },
    });
    if (usuarios.length !== usuarioIds.length) {
      throw new BadRequestException('Uno o más usuarios no existen');
    }
    for (const u of usuarios) {
      if (!personalIds.has(u.id)) {
        throw new BadRequestException(
          `El usuario ${u.nombreCompleto} no está en el personal del proyecto`,
        );
      }
    }

    const roles = await this.rolesDeUsuarios(usuarioIds);
    const fueraDeCampo = usuarios.filter(
      (u) => !esPersonalDeCampo(roles.get(u.id)),
    );
    if (fueraDeCampo.length) {
      throw new BadRequestException(
        `Solo técnicos y socioempresariales llevan cuota: ${fueraDeCampo
          .map((u) => u.nombreCompleto)
          .join(', ')}`,
      );
    }

    const mapaUsuarios = new Map(usuarios.map((u) => [u.id, u]));
    const guardadas: AsignacionMeta[] = [];

    for (const item of dto.asignaciones) {
      const existente = await this.asignacionRepository.findOne({
        where: {
          meta: { id: meta.id },
          usuario: { id: item.usuarioId },
          metaPeriodo: periodo ? { id: periodo.id } : IsNull(),
        },
        relations: { meta: true, usuario: true, metaPeriodo: true },
      });

      if (existente) {
        existente.cantidadAsignada = item.cantidadAsignada;
        existente.notas = item.notas ?? existente.notas;
        guardadas.push(await this.asignacionRepository.save(existente));
      } else {
        const nueva = this.asignacionRepository.create({
          meta,
          usuario: mapaUsuarios.get(item.usuarioId)!,
          metaPeriodo: periodo,
          cantidadAsignada: item.cantidadAsignada,
          notas: item.notas ?? null,
        });
        guardadas.push(await this.asignacionRepository.save(nueva));
      }
    }

    return Promise.all(
      guardadas.map((a) => this.enriquecerAsignacion(a, proyecto)),
    );
  }

  /**
   * "Todo el proyecto" de una meta dividida por meses: por persona, la suma
   * de sus cuotas mensuales y lo aprobado en esos meses. Solo lectura.
   */
  async resumenCuotasMeses(
    proyectoId: string,
    metaId: string,
    usuario?: Usuario,
  ): Promise<ResumenCuotasMesesDto[]> {
    if (usuario) {
      await this.alcanceTerritorialService.assertProyectoVisible(
        usuario,
        proyectoId,
      );
    }
    await this.cargarMetaDeProyecto(metaId, proyectoId);
    const [asignaciones, ejecutado] = await Promise.all([
      this.asignacionRepository
        .createQueryBuilder('asig')
        .innerJoinAndSelect('asig.usuario', 'usuario')
        .innerJoinAndSelect('asig.metaPeriodo', 'periodo')
        .where('asig.meta_id = :metaId', { metaId })
        .getMany(),
      sumarEjecutadoPorUsuarioYMes(this.jornadaRepository, metaId),
    ]);

    const porUsuario = new Map<string, ResumenCuotasMesesDto>();
    for (const a of asignaciones) {
      const item = porUsuario.get(a.usuario.id) ?? {
        usuario: {
          id: a.usuario.id,
          nombreCompleto: a.usuario.nombreCompleto,
          correo: a.usuario.correo,
        },
        meses: [],
        cantidadTotal: 0,
        ejecutado: 0,
      };
      const cantidad = Math.round(Number(a.cantidadAsignada));
      const hecho =
        ejecutado.get(
          `${a.usuario.id}:${a.metaPeriodo!.anio}:${a.metaPeriodo!.mes}`,
        ) ?? 0;
      item.meses.push({
        anio: a.metaPeriodo!.anio,
        mes: a.metaPeriodo!.mes,
        cantidad,
        ejecutado: hecho,
      });
      item.cantidadTotal += cantidad;
      item.ejecutado += hecho;
      porUsuario.set(a.usuario.id, item);
    }
    return [...porUsuario.values()]
      .map((r) => ({
        ...r,
        meses: r.meses.sort((x, y) => x.anio - y.anio || x.mes - y.mes),
      }))
      .sort(
        (a, b) =>
          b.cantidadTotal - a.cantidadTotal ||
          a.usuario.nombreCompleto.localeCompare(
            b.usuario.nombreCompleto,
            'es',
          ),
      );
  }

  /** Quita cuotas del proyecto (p. ej. las de quien no trabaja la meta). */
  async eliminarAsignaciones(
    proyectoId: string,
    ids: string[],
  ): Promise<{ eliminadas: number }> {
    await this.asegurarProyecto(proyectoId);
    // Solo las que pertenecen a metas de este proyecto.
    const filas: Array<{ id: string }> = await this.asignacionRepository
      .createQueryBuilder('asig')
      .innerJoin('asig.meta', 'meta')
      .innerJoin('meta.proceso', 'proceso')
      .innerJoin('proceso.subactividad', 'sub')
      .innerJoin('sub.actividad', 'actividad')
      .select('asig.id', 'id')
      .where('asig.id IN (:...ids)', { ids })
      .andWhere('actividad.proyecto_id = :proyectoId', { proyectoId })
      .getRawMany();
    if (filas.length !== ids.length) {
      throw new BadRequestException(
        'Alguna cuota no existe o no pertenece al proyecto',
      );
    }
    await this.asignacionRepository.delete({ id: In(ids) });
    return { eliminadas: ids.length };
  }

  async listarPorProyecto(
    proyectoId: string,
    filtros: FiltrosAsignacionMetaDto,
    usuario?: Usuario,
  ): Promise<RespuestaAsignacionMetaDto[]> {
    if (usuario) {
      await this.alcanceTerritorialService.assertProyectoVisible(
        usuario,
        proyectoId,
      );
    }
    const proyecto = await this.fechasProyecto(proyectoId);

    const qb = this.asignacionRepository
      .createQueryBuilder('asig')
      .innerJoinAndSelect('asig.meta', 'meta')
      .innerJoinAndSelect('meta.proceso', 'proceso')
      .innerJoinAndSelect('proceso.subactividad', 'sub')
      .innerJoinAndSelect('sub.actividad', 'actividad')
      .innerJoinAndSelect('asig.usuario', 'usuario')
      .leftJoinAndSelect('asig.metaPeriodo', 'periodo')
      .where('actividad.proyecto_id = :proyectoId', { proyectoId });

    if (filtros.metaId) {
      qb.andWhere('meta.id = :metaId', { metaId: filtros.metaId });
    }
    if (filtros.anio != null && filtros.mes != null) {
      qb.andWhere('periodo.anio = :anio', { anio: filtros.anio }).andWhere(
        'periodo.mes = :mes',
        { mes: filtros.mes },
      );
    } else if (filtros.metaId) {
      qb.andWhere('periodo.id IS NULL');
    }

    const filas = await qb.getMany();
    return Promise.all(
      filas.map((a) => this.enriquecerAsignacion(a, proyecto)),
    );
  }

  /** Técnicos y socioempresariales del proyecto: los únicos que llevan cuota. */
  async personalDeCampo(
    proyectoId: string,
    usuario?: Usuario,
    meta?: { metaId?: string; metaPeriodoId?: string },
  ): Promise<PersonaCampoDto[]> {
    if (usuario) {
      await this.alcanceTerritorialService.assertProyectoVisible(
        usuario,
        proyectoId,
      );
    }
    const proyecto = await this.cargarProyectoConPersonal(proyectoId);
    const personal = proyecto.personal ?? [];
    const [roles, conteos] = await Promise.all([
      this.rolesDeUsuarios(personal.map((u) => u.id)),
      meta?.metaId
        ? this.jornadasPorPersonaEnMeta(
            proyectoId,
            meta.metaId,
            meta.metaPeriodoId,
          )
        : Promise.resolve(new Map<string, number>()),
    ]);
    return personal
      .filter((u) => esPersonalDeCampo(roles.get(u.id)))
      .map((u) => ({
        id: u.id,
        nombreCompleto: u.nombreCompleto,
        correo: u.correo,
        conteoJornadas: conteos.get(u.id) ?? 0,
        rol: (roles.get(u.id) ?? [])
          .map((r) => etiquetaRol(r.nombre))
          .join(', '),
      }))
      .sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, 'es'));
  }

  /** Jornadas (no canceladas) de cada responsable en una meta; con periodo, solo ese mes. */
  private async jornadasPorPersonaEnMeta(
    proyectoId: string,
    metaId: string,
    metaPeriodoId?: string,
  ): Promise<Map<string, number>> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .select('jornada.tecnico_responsable_id', 'usuarioId')
      .addSelect('COUNT(*)', 'conteo')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.meta_id = :metaId', { metaId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .andWhere('jornada.tecnico_responsable_id IS NOT NULL')
      .groupBy('jornada.tecnico_responsable_id');
    if (metaPeriodoId) {
      const periodo = await this.periodoRepository.findOne({
        where: { id: metaPeriodoId, meta: { id: metaId } },
      });
      if (!periodo) {
        throw new BadRequestException('Periodo inválido para la meta');
      }
      this.aplicarRango(qb, { anio: periodo.anio, mes: periodo.mes });
    }
    const filas = await qb.getRawMany<{ usuarioId: string; conteo: string }>();
    return new Map(filas.map((f) => [f.usuarioId, Number(f.conteo)]));
  }

  /** Roles activos de cada usuario, en una sola consulta. */
  private async rolesDeUsuarios(
    usuarioIds: string[],
  ): Promise<Map<string, RolUsuario[]>> {
    const mapa = new Map<string, RolUsuario[]>();
    if (!usuarioIds.length) return mapa;
    const filas: Array<{ usuarioId: string; nombre: string; nivel: string }> =
      await this.usuarioRepository.query(
        `SELECT ur.usuario_id AS "usuarioId", r.nombre, r.nivel_acceso AS nivel
           FROM usuario_roles ur
           JOIN roles r ON r.id = ur.rol_id
          WHERE ur.usuario_id = ANY($1::uuid[]) AND r.esta_activo = true`,
        [usuarioIds],
      );
    for (const f of filas) {
      const lista = mapa.get(f.usuarioId) ?? [];
      lista.push({ nombre: f.nombre, nivel: f.nivel as NivelAccesoRol });
      mapa.set(f.usuarioId, lista);
    }
    return mapa;
  }

  async sugerirReparto(
    proyectoId: string,
    metaId: string,
    metaPeriodoId?: string,
  ): Promise<SugerenciaRepartoDto[]> {
    const proyecto = await this.cargarProyectoConPersonal(proyectoId);
    const meta = await this.cargarMetaDeProyecto(metaId, proyectoId);

    let periodo: MetaPeriodo | null = null;
    let anio: number | undefined;
    let mes: number | undefined;
    if (metaPeriodoId) {
      periodo = await this.periodoRepository.findOne({
        where: { id: metaPeriodoId, meta: { id: meta.id } },
      });
      if (!periodo) {
        throw new BadRequestException('Periodo inválido para la meta');
      }
      anio = periodo.anio;
      mes = periodo.mes;
    }

    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .innerJoin('jornada.tecnicoResponsable', 'tecnico')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.meta_id = :metaId', { metaId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('tecnico.id', 'usuarioId')
      .addSelect('tecnico.nombre_completo', 'nombreCompleto')
      .addSelect('tecnico.correo', 'correo')
      .addSelect('COUNT(*)', 'conteo')
      .groupBy('tecnico.id')
      .addGroupBy('tecnico.nombre_completo')
      .addGroupBy('tecnico.correo');

    if (anio != null && mes != null) {
      const inicio = new Date(anio, mes - 1, 1);
      const fin = new Date(anio, mes, 0);
      qb.andWhere('jornada.fecha >= :inicio', { inicio }).andWhere(
        'jornada.fecha <= :fin',
        { fin },
      );
    }

    const participantes = await qb.getRawMany<{
      usuarioId: string;
      nombreCompleto: string;
      correo: string;
      conteo: string;
    }>();

    // Solo técnicos y socioempresariales del proyecto: un coordinador puede
    // figurar como responsable de alguna jornada, pero no lleva cuota.
    const personal = proyecto.personal ?? [];
    const roles = await this.rolesDeUsuarios(personal.map((u) => u.id));
    const deCampo = personal.filter((u) => esPersonalDeCampo(roles.get(u.id)));
    const idsCampo = new Set(deCampo.map((u) => u.id));
    const filtrados = participantes
      .filter((p) => idsCampo.has(p.usuarioId))
      .map((p) => ({
        usuario: {
          id: p.usuarioId,
          nombreCompleto: p.nombreCompleto,
          correo: p.correo,
        },
        conteoJornadas: Number(p.conteo),
      }));

    const base =
      periodo != null
        ? Number(periodo.cantidadPlaneada)
        : Number(meta.cantidadTotal);

    // Sin jornadas previas en la meta se reparte entre todo el personal de campo.
    const candidatos = filtrados.length
      ? filtrados
      : deCampo.map((u) => ({
          usuario: {
            id: u.id,
            nombreCompleto: u.nombreCompleto,
            correo: u.correo,
          },
          conteoJornadas: 0,
        }));

    // Enteros: no existe media jornada. La unidad de más va primero a quien
    // más jornadas lleva en la meta.
    candidatos.sort(
      (a, b) =>
        b.conteoJornadas - a.conteoJornadas ||
        a.usuario.nombreCompleto.localeCompare(b.usuario.nombreCompleto, 'es'),
    );
    const cantidades = repartirEnEnteros(base, candidatos.length);
    return candidatos.map((c, i) => ({
      ...c,
      cantidadSugerida: cantidades[i],
    }));
  }

  async productividadProyecto(
    proyectoId: string,
    filtros: FiltrosProductividadDto,
    usuario?: Usuario,
  ): Promise<ProductividadPersonaDto[]> {
    if (usuario) {
      await this.alcanceTerritorialService.assertProyectoVisible(
        usuario,
        proyectoId,
      );
    }
    const anio = filtros.anio ?? new Date().getFullYear();
    const mes = filtros.mes ?? new Date().getMonth() + 1;

    const [, asignaciones, activos] = await Promise.all([
      this.asegurarProyecto(proyectoId),
      this.asignacionesDelPeriodo({ proyectoId }, anio, mes),
      this.tecnicosActivosEnPeriodo(proyectoId, anio, mes),
    ]);

    // Solo se evalúa por jornadas a técnicos y socioempresariales; los
    // coordinadores tienen sus propias métricas (metricasCoordinacion).
    const roles = await this.rolesDeUsuarios([
      ...new Set([
        ...asignaciones.map((a) => a.usuario.id),
        ...activos.map((t) => t.usuarioId),
      ]),
    ]);
    const deCampo = (id: string) => esPersonalDeCampo(roles.get(id));

    const porUsuario = new Map<string, ProductividadPersonaDto>();
    const sumaPorcentajes = new Map<string, number>();

    for (const a of asignaciones) {
      if (a.cantidadAsignada <= 0 || !deCampo(a.usuario.id)) continue;
      const actual = this.basePersona(
        a.usuario.id,
        a.usuario.nombreCompleto,
        proyectoId,
      );
      const prev = porUsuario.get(a.usuario.id) ?? actual;
      prev.cantidadAsignada += a.cantidadAsignada;
      prev.ejecutado += a.ejecutado;
      prev.cuotasAsignadas += 1;
      prev.cuotas.push({
        metaNombre: a.metaNombre,
        cantidad: a.cantidadAsignada,
        ejecutado: a.ejecutado,
        enRevision: a.enRevision,
        esperadoAlCorte: a.esperadoAlCorte,
        estado: a.estado,
        delMes: a.anio != null && a.mes != null,
      });
      if (a.esperadoAlCorte != null) {
        prev.esperadoAlCorte = (prev.esperadoAlCorte ?? 0) + a.esperadoAlCorte;
      }
      prev.estadoCuotas = peorEstado(prev.estadoCuotas, a.estado);
      prev.tipoCuotas = unirTipoCuotas(
        prev.tipoCuotas,
        a.anio != null && a.mes != null ? 'MES' : 'PROYECTO',
      );
      porUsuario.set(a.usuario.id, prev);
      sumaPorcentajes.set(
        a.usuario.id,
        (sumaPorcentajes.get(a.usuario.id) ?? 0) + a.cumplimientoPorcentaje,
      );
    }
    for (const [usuarioId, persona] of porUsuario) {
      persona.cumplimientoPorcentaje = this.promedio(
        sumaPorcentajes.get(usuarioId) ?? 0,
        persona.cuotasAsignadas,
      );
    }

    // Incluir técnicos con jornadas aunque no tengan cuota asignada
    for (const t of activos) {
      if (!porUsuario.has(t.usuarioId) && deCampo(t.usuarioId)) {
        porUsuario.set(
          t.usuarioId,
          this.basePersona(t.usuarioId, t.nombreCompleto, proyectoId),
        );
      }
    }

    const metricas = await this.metricasAgentesProyecto(
      proyectoId,
      [...porUsuario.keys()],
      anio,
      mes,
    );
    const resultado = [...porUsuario.values()].map((p) =>
      this.completarMetricasAgente(p, metricas.get(p.usuarioId)),
    );

    return this.ordenarPorEficiencia(resultado);
  }

  async cumplimientoEquipoGlobal(
    anio?: number,
    mes?: number,
    limite?: number,
    proyectoIds?: string[] | null,
    usuario?: Usuario,
  ): Promise<ProductividadPersonaDto[]> {
    const ids = usuario
      ? await this.alcanceTerritorialService.idsProyectosVisibles(usuario)
      : proyectoIds;
    const completo = await this.equipoGlobalCompleto(anio, mes, ids);
    return limite ? completo.slice(0, limite) : completo;
  }

  /**
   * Coordinadores (y demás roles que revisan o asignan): se miden por cuántas
   * jornadas asignaron, aprobaron y devolvieron en el mes, según Seguimiento.
   * Sin proyectoId se suman todos los proyectos activos visibles.
   */
  async metricasCoordinacion(
    filtros: FiltrosProductividadDto,
    usuario?: Usuario,
  ): Promise<MetricasCoordinadorDto[]> {
    const anio = filtros.anio ?? new Date().getFullYear();
    const mes = filtros.mes ?? new Date().getMonth() + 1;

    let proyectoIds: string[];
    if (filtros.proyectoId) {
      if (usuario) {
        await this.alcanceTerritorialService.assertProyectoVisible(
          usuario,
          filtros.proyectoId,
        );
      }
      proyectoIds = [filtros.proyectoId];
    } else {
      const visibles = usuario
        ? await this.alcanceTerritorialService.idsProyectosVisibles(usuario)
        : null;
      if (visibles && visibles.length === 0) return [];
      const activos = await this.proyectoRepository.find({
        where: visibles
          ? { id: In(visibles), estado: EstadoProyecto.ACTIVO }
          : { estado: EstadoProyecto.ACTIVO },
        select: { id: true },
      });
      proyectoIds = activos.map((p) => p.id);
    }
    if (!proyectoIds.length) return [];

    const { desde, hasta } = rangoMes(anio, mes);
    type Fila = { actorId: string; total: string };
    const [asignadas, aprobadas, devueltas] = await Promise.all([
      // Asignadas: jornadas del mes (por su fecha) que el actor creó.
      this.usuarioRepository.query<Fila[]>(
        `SELECT e.actor_id AS "actorId", COUNT(DISTINCT j.id) AS total
           FROM eventos_cronologia e
           JOIN jornadas j ON j.id = e.entidad_id
          WHERE e.proyecto_id = ANY($1::uuid[])
            AND e.accion = 'JORNADA_CREADA'
            AND j.estado <> $2
            AND j.fecha BETWEEN $3 AND $4
          GROUP BY e.actor_id`,
        [proyectoIds, EstadoJornada.CANCELADA, desde, hasta],
      ),
      // Aprobadas y devueltas: por el día en que lo hizo (hora de Colombia).
      this.usuarioRepository.query<Fila[]>(
        `SELECT e.actor_id AS "actorId", COUNT(DISTINCT e.entidad_id) AS total
           FROM eventos_cronologia e
          WHERE e.proyecto_id = ANY($1::uuid[])
            AND e.accion = 'JORNADA_APROBADA'
            AND (e.ocurrido_en AT TIME ZONE 'America/Bogota')::date BETWEEN $2 AND $3
          GROUP BY e.actor_id`,
        [proyectoIds, desde, hasta],
      ),
      this.usuarioRepository.query<Fila[]>(
        `SELECT e.actor_id AS "actorId", COUNT(*) AS total
           FROM eventos_cronologia e
          WHERE e.proyecto_id = ANY($1::uuid[])
            AND e.accion = 'JORNADA_RECHAZADA'
            AND (e.ocurrido_en AT TIME ZONE 'America/Bogota')::date BETWEEN $2 AND $3
          GROUP BY e.actor_id`,
        [proyectoIds, desde, hasta],
      ),
    ]);

    const conteos = new Map<
      string,
      { asignadas: number; aprobadas: number; devueltas: number }
    >();
    const sumar = (
      filas: Fila[],
      campo: 'asignadas' | 'aprobadas' | 'devueltas',
    ) => {
      for (const f of filas) {
        const c = conteos.get(f.actorId) ?? {
          asignadas: 0,
          aprobadas: 0,
          devueltas: 0,
        };
        c[campo] += Number(f.total);
        conteos.set(f.actorId, c);
      }
    };
    sumar(asignadas, 'asignadas');
    sumar(aprobadas, 'aprobadas');
    sumar(devueltas, 'devueltas');

    const ids = [...conteos.keys()];
    if (!ids.length) return [];
    const [usuarios, roles] = await Promise.all([
      this.usuarioRepository.find({
        where: { id: In(ids) },
        select: { id: true, nombreCompleto: true },
      }),
      this.rolesDeUsuarios(ids),
    ]);

    return usuarios
      .filter((u) => {
        const r = roles.get(u.id) ?? [];
        // Fuera: personal de campo (se evalúa por jornadas) y administración
        // con acceso total (no es coordinación de campo).
        return (
          r.length > 0 &&
          !esPersonalDeCampo(r) &&
          !r.some((x) => x.nivel === NivelAccesoRol.TOTAL)
        );
      })
      .map((u) => {
        const c = conteos.get(u.id)!;
        const principal = [...(roles.get(u.id) ?? [])].sort(
          (a, b) => ordenJerarquiaRol(a.nombre) - ordenJerarquiaRol(b.nombre),
        )[0];
        return {
          usuarioId: u.id,
          nombreCompleto: u.nombreCompleto,
          rol: principal ? etiquetaRol(principal.nombre) : '',
          jornadasAsignadas: c.asignadas,
          jornadasAprobadas: c.aprobadas,
          jornadasDevueltas: c.devueltas,
        };
      })
      .sort(
        (a, b) =>
          b.jornadasAprobadas +
          b.jornadasAsignadas -
          (a.jornadasAprobadas + a.jornadasAsignadas),
      );
  }

  private async equipoGlobalCompleto(
    anio?: number,
    mes?: number,
    proyectoIds?: string[] | null,
  ): Promise<ProductividadPersonaDto[]> {
    const a = anio ?? new Date().getFullYear();
    const m = mes ?? new Date().getMonth() + 1;

    if (proyectoIds && proyectoIds.length === 0) return [];

    const proyectos = await this.proyectoRepository.find({
      where: proyectoIds
        ? { id: In(proyectoIds), estado: EstadoProyecto.ACTIVO }
        : { estado: EstadoProyecto.ACTIVO },
      select: { id: true, nombre: true },
    });

    const mapa = new Map<string, ProductividadPersonaDto>();

    const rankings = await Promise.all(
      proyectos.map((p) =>
        this.productividadProyecto(p.id, { anio: a, mes: m }),
      ),
    );

    for (const [i, p] of proyectos.entries()) {
      const ranking = rankings[i];
      for (const r of ranking) {
        const actual = mapa.get(r.usuarioId) ?? {
          ...this.basePersona(r.usuarioId, r.nombreCompleto),
          proyectoId: p.id,
          proyectoNombre: p.nombre,
        };
        actual.cumplimientoPorcentaje = this.promedio(
          actual.cumplimientoPorcentaje * actual.cuotasAsignadas +
            r.cumplimientoPorcentaje * r.cuotasAsignadas,
          actual.cuotasAsignadas + r.cuotasAsignadas,
        );
        actual.cuotasAsignadas += r.cuotasAsignadas;
        if (r.esperadoAlCorte != null) {
          actual.esperadoAlCorte =
            (actual.esperadoAlCorte ?? 0) + r.esperadoAlCorte;
        }
        actual.estadoCuotas = peorEstado(actual.estadoCuotas, r.estadoCuotas);
        actual.tipoCuotas = unirTipoCuotas(actual.tipoCuotas, r.tipoCuotas);
        actual.cuotas = [...actual.cuotas, ...r.cuotas];
        actual.cantidadAsignada += r.cantidadAsignada;
        actual.ejecutado += r.ejecutado;
        actual.conteoJornadas += r.conteoJornadas;
        actual.jornadasAprobadas += r.jornadasAprobadas;
        actual.jornadasEnRevision += r.jornadasEnRevision;
        actual.jornadasConEvidencia += r.jornadasConEvidencia;
        actual.formulariosEnviados += r.formulariosEnviados;
        actual.rechazosRevision =
          (actual.rechazosRevision ?? 0) + (r.rechazosRevision ?? 0);
        actual.beneficiariosAtendidos += r.beneficiariosAtendidos;
        actual.veredasCubiertas += r.veredasCubiertas;
        if (!actual.proyectoNombre) {
          actual.proyectoId = p.id;
          actual.proyectoNombre = p.nombre;
        }
        mapa.set(r.usuarioId, actual);
      }
    }

    const enriquecidos = [...mapa.values()].map((p) => {
      p.promedioBeneficiariosPorJornada =
        p.conteoJornadas > 0
          ? Math.round((p.beneficiariosAtendidos / p.conteoJornadas) * 10) / 10
          : 0;
      p.ritmoEjecucion =
        p.conteoJornadas > 0
          ? Math.round((p.ejecutado / p.conteoJornadas) * 10) / 10
          : 0;
      return p;
    });

    return this.ordenarPorEficiencia(enriquecidos).filter(
      (p) => p.conteoJornadas > 0 || p.cuotasAsignadas > 0,
    );
  }

  private promedio(suma: number, cantidad: number): number {
    return cantidad > 0 ? Math.round((suma / cantidad) * 10) / 10 : 0;
  }

  private basePersona(
    usuarioId: string,
    nombreCompleto: string,
    proyectoId?: string,
  ): ProductividadPersonaDto {
    return {
      usuarioId,
      nombreCompleto,
      cantidadAsignada: 0,
      ejecutado: 0,
      cumplimientoPorcentaje: 0,
      cuotasAsignadas: 0,
      indiceEficiencia: 0,
      conteoJornadas: 0,
      jornadasAprobadas: 0,
      jornadasEnRevision: 0,
      jornadasConEvidencia: 0,
      formulariosEnviados: 0,
      rechazosRevision: 0,
      beneficiariosAtendidos: 0,
      veredasCubiertas: 0,
      promedioBeneficiariosPorJornada: 0,
      ritmoEjecucion: 0,
      esperadoAlCorte: null,
      estadoCuotas: null,
      tipoCuotas: null,
      cuotas: [],
      proyectoId,
    };
  }

  private completarMetricasAgente(
    base: ProductividadPersonaDto,
    m: MetricasAgente = METRICAS_AGENTE_VACIAS,
  ): ProductividadPersonaDto {
    const {
      conteoJornadas,
      jornadasAprobadas,
      jornadasEnRevision,
      jornadasConEvidencia,
      formulariosEnviados,
      rechazosRevision,
      beneficiariosAtendidos,
      veredasCubiertas,
    } = m;

    return {
      ...base,
      conteoJornadas,
      jornadasAprobadas,
      jornadasEnRevision,
      jornadasConEvidencia,
      formulariosEnviados,
      rechazosRevision,
      beneficiariosAtendidos,
      veredasCubiertas,
      promedioBeneficiariosPorJornada:
        conteoJornadas > 0
          ? Math.round((beneficiariosAtendidos / conteoJornadas) * 10) / 10
          : 0,
      ritmoEjecucion:
        conteoJornadas > 0
          ? Math.round((base.ejecutado / conteoJornadas) * 10) / 10
          : 0,
      indiceEficiencia: 0,
    };
  }

  /**
   * Métricas de todos los agentes de un proyecto en un periodo: 8 consultas
   * agrupadas por usuario y en paralelo, en lugar de 8 por agente.
   * Mismas reglas que contarJornadasUsuario, contarJornadasAprobadas, etc.
   */
  private async metricasAgentesProyecto(
    proyectoId: string,
    usuarioIds: string[],
    anio: number,
    mes: number,
  ): Promise<Map<string, MetricasAgente>> {
    const resultado = new Map<string, MetricasAgente>();
    if (!usuarioIds.length) return resultado;

    type Fila = { usuarioId: string; total: string };
    const jornadasBase = () => {
      const qb = this.jornadaRepository
        .createQueryBuilder('jornada')
        .select('jornada.tecnico_responsable_id', 'usuarioId')
        .where(sqlSoloEjecucion('jornada'))
        .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
        .andWhere('jornada.tecnico_responsable_id IN (:...usuarioIds)', {
          usuarioIds,
        })
        .andWhere('jornada.estado != :cancelada', {
          cancelada: EstadoJornada.CANCELADA,
        })
        .groupBy('jornada.tecnico_responsable_id');
      this.aplicarPeriodo(qb, anio, mes);
      return qb;
    };
    const inicio = new Date(anio, mes - 1, 1);
    const fin = new Date(anio, mes, 0, 23, 59, 59);

    const [
      jornadas,
      aprobadas,
      enRevision,
      conEvidencia,
      formularios,
      rechazos,
      beneficiarios,
      veredas,
    ] = await Promise.all([
      jornadasBase().addSelect('COUNT(*)', 'total').getRawMany<Fila>(),
      jornadasBase()
        .andWhere('jornada.estado_funcional = :aprobado', {
          aprobado: EstadoFuncional.APROBADO,
        })
        .addSelect('COUNT(*)', 'total')
        .getRawMany<Fila>(),
      // Enviadas y esperando aprobación.
      jornadasBase()
        .andWhere('jornada.estado_funcional = :enRevision', {
          enRevision: EstadoFuncional.EN_REVISION,
        })
        .addSelect('COUNT(*)', 'total')
        .getRawMany<Fila>(),
      jornadasBase()
        .innerJoin(
          Evidencia,
          'evidencia',
          'evidencia.jornada_id = jornada.id AND evidencia.tipo = :tipoFoto',
          { tipoFoto: TipoEvidencia.FOTO },
        )
        .addSelect('COUNT(DISTINCT jornada.id)', 'total')
        .getRawMany<Fila>(),
      this.envioRepository
        .createQueryBuilder('envio')
        .innerJoin('envio.jornada', 'jornada')
        .select('envio.usuario_id', 'usuarioId')
        .addSelect('COUNT(*)', 'total')
        .where(sqlSoloEjecucion('jornada'))
        .andWhere('envio.usuario_id IN (:...usuarioIds)', { usuarioIds })
        .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
        // Por la fecha de la jornada (no la del envío): si un administrador
        // movió la jornada a otro mes, su formulario cuenta en ese mes.
        .andWhere('jornada.fecha >= :inicioMes', {
          inicioMes: `${anio}-${String(mes).padStart(2, '0')}-01`,
        })
        .andWhere('jornada.fecha <= :finMes', {
          finMes: `${anio}-${String(mes).padStart(2, '0')}-${String(
            new Date(anio, mes, 0).getDate(),
          ).padStart(2, '0')}`,
        })
        .groupBy('envio.usuario_id')
        .getRawMany<Fila>(),
      this.rejectionRepository
        .createQueryBuilder('rechazo')
        .innerJoin(Jornada, 'jornada', 'jornada.id = rechazo.jornada_id')
        .select('jornada.tecnico_responsable_id', 'usuarioId')
        .addSelect('COUNT(*)', 'total')
        .where(sqlSoloEjecucion('jornada'))
        .andWhere('jornada.tecnico_responsable_id IN (:...usuarioIds)', {
          usuarioIds,
        })
        .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
        .andWhere('jornada.estado != :cancelada', {
          cancelada: EstadoJornada.CANCELADA,
        })
        .andWhere('rechazo.rejected_at >= :inicio', { inicio })
        .andWhere('rechazo.rejected_at <= :fin', { fin })
        .groupBy('jornada.tecnico_responsable_id')
        .getRawMany<Fila>(),
      jornadasBase()
        .innerJoin('jornada.beneficiarios', 'b')
        .addSelect('COUNT(DISTINCT b.id)', 'total')
        .getRawMany<Fila>(),
      jornadasBase()
        .andWhere('jornada.vereda_id IS NOT NULL')
        .addSelect('COUNT(DISTINCT jornada.vereda_id)', 'total')
        .getRawMany<Fila>(),
    ]);

    const metrica = (usuarioId: string): MetricasAgente => {
      let m = resultado.get(usuarioId);
      if (!m) {
        m = { ...METRICAS_AGENTE_VACIAS };
        resultado.set(usuarioId, m);
      }
      return m;
    };
    const volcar = (filas: Fila[], campo: keyof MetricasAgente) => {
      for (const f of filas) metrica(f.usuarioId)[campo] = Number(f.total);
    };
    volcar(jornadas, 'conteoJornadas');
    volcar(aprobadas, 'jornadasAprobadas');
    volcar(enRevision, 'jornadasEnRevision');
    volcar(conEvidencia, 'jornadasConEvidencia');
    volcar(formularios, 'formulariosEnviados');
    volcar(rechazos, 'rechazosRevision');
    volcar(beneficiarios, 'beneficiariosAtendidos');
    volcar(veredas, 'veredasCubiertas');
    return resultado;
  }

  private ordenarPorEficiencia(
    personas: ProductividadPersonaDto[],
  ): ProductividadPersonaDto[] {
    const maxJ = Math.max(...personas.map((p) => p.conteoJornadas), 1);
    const maxB = Math.max(...personas.map((p) => p.beneficiariosAtendidos), 1);
    const maxV = Math.max(...personas.map((p) => p.veredasCubiertas), 1);
    const maxF = Math.max(...personas.map((p) => p.formulariosEnviados), 1);

    return personas
      .map((p) => {
        const cumplimiento =
          p.cuotasAsignadas > 0
            ? Math.min(p.cumplimientoPorcentaje, 120) / 1.2
            : p.conteoJornadas > 0
              ? 50
              : 0;
        const jornadas = (p.conteoJornadas / maxJ) * 100;
        const benef = (p.beneficiariosAtendidos / maxB) * 100;
        const veredas = (p.veredasCubiertas / maxV) * 100;
        const evid =
          p.conteoJornadas > 0
            ? (p.jornadasConEvidencia / p.conteoJornadas) * 100
            : 0;
        const forms = (p.formulariosEnviados / maxF) * 100;
        const calidad =
          p.conteoJornadas + p.formulariosEnviados > 0
            ? Math.max(
                0,
                100 -
                  (p.rechazosRevision / Math.max(p.conteoJornadas, 1)) * 100,
              )
            : 100;
        const indiceEficiencia = Math.round(
          cumplimiento * 0.28 +
            jornadas * 0.2 +
            benef * 0.16 +
            evid * 0.1 +
            veredas * 0.08 +
            forms * 0.08 +
            calidad * 0.1,
        );
        return { ...p, indiceEficiencia };
      })
      .sort((a, b) => b.indiceEficiencia - a.indiceEficiencia);
  }

  private async tecnicosActivosEnPeriodo(
    proyectoId: string,
    anio: number,
    mes: number,
  ): Promise<Array<{ usuarioId: string; nombreCompleto: string }>> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .innerJoin('jornada.tecnicoResponsable', 'tecnico')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('tecnico.id', 'usuarioId')
      .addSelect('tecnico.nombre_completo', 'nombreCompleto')
      .groupBy('tecnico.id')
      .addGroupBy('tecnico.nombre_completo');
    this.aplicarPeriodo(qb, anio, mes);
    return qb.getRawMany<{ usuarioId: string; nombreCompleto: string }>();
  }

  /**
   * Rechazos en revisión del trabajo del técnico (jornada, documento/formulario o evidencia).
   * Los envíos no se rechazan uno a uno: se rechaza la jornada o el documento asociado.
   */
  private async contarRechazosRevision(
    usuarioId: string,
    proyectoId?: string,
    anio?: number,
    mes?: number,
  ): Promise<number> {
    const qb = this.rejectionRepository
      .createQueryBuilder('rechazo')
      .innerJoin(Jornada, 'jornada', 'jornada.id = rechazo.jornada_id')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      });

    if (proyectoId) {
      qb.andWhere('jornada.proyecto_id = :proyectoId', { proyectoId });
    }

    if (anio != null && mes != null) {
      const inicio = new Date(anio, mes - 1, 1);
      const fin = new Date(anio, mes, 0, 23, 59, 59);
      qb.andWhere('rechazo.rejected_at >= :inicio', { inicio }).andWhere(
        'rechazo.rejected_at <= :fin',
        { fin },
      );
    }

    return qb.getCount();
  }

  async productividadUsuario(
    usuarioId: string,
    filtros: FiltrosProductividadDto,
  ): Promise<ProductividadUsuarioDetalleDto> {
    const usuario = await this.usuarioRepository.findOne({
      where: { id: usuarioId },
    });
    if (!usuario) {
      throw new NotFoundException(`Usuario ${usuarioId} no encontrado`);
    }

    const anio = filtros.anio;
    const mes = filtros.mes;

    const { vigentes: asignaciones, otrosMeses } =
      await this.cargarAsignaciones(
        { usuarioId, proyectoId: filtros.proyectoId },
        anio,
        mes,
      );

    const totalAsignado = asignaciones.reduce(
      (s, a) => s + a.cantidadAsignada,
      0,
    );
    const totalEjecutado = asignaciones.reduce((s, a) => s + a.ejecutado, 0);
    const cumplimientoPromedio =
      asignaciones.length > 0
        ? Math.round(
            (asignaciones.reduce((s, a) => s + a.cumplimientoPorcentaje, 0) /
              asignaciones.length) *
              10,
          ) / 10
        : 0;

    const proyectoId = filtros.proyectoId;
    const conteoJornadas = await this.contarJornadasUsuario(
      usuarioId,
      proyectoId,
      anio,
      mes,
    );
    const beneficiariosAtendidos = await this.contarBeneficiariosUsuario(
      usuarioId,
      proyectoId,
      anio,
      mes,
    );
    const veredasCubiertas = proyectoId
      ? await this.contarVeredasUsuario(proyectoId, usuarioId, anio, mes)
      : await this.contarVeredasUsuarioGlobal(usuarioId, anio, mes);
    const rechazosRevision = await this.contarRechazosRevision(
      usuarioId,
      proyectoId,
      anio,
      mes,
    );

    return {
      usuario: {
        id: usuario.id,
        nombreCompleto: usuario.nombreCompleto,
        correo: usuario.correo,
      },
      asignaciones,
      totalAsignado,
      totalEjecutado,
      cumplimientoPromedio,
      conteoJornadas,
      beneficiariosAtendidos,
      veredasCubiertas,
      rechazosRevision,
      cuotasEnOtrosMeses: otrosMeses,
    };
  }

  /**
   * Fallos / incumplimientos del periodo respecto a la cuota personal asignada.
   * Base para evaluación individual (cuántas metas no se cumplieron vs planeación).
   */
  async desviacionesVsPlaneacion(
    usuarioId: string,
    filtros: FiltrosProductividadDto,
  ): Promise<ResumenDesviacionesDto> {
    const anio = filtros.anio ?? new Date().getFullYear();
    const mes = filtros.mes ?? new Date().getMonth() + 1;
    const detalleUsuario = await this.productividadUsuario(usuarioId, {
      ...filtros,
      anio,
      mes,
    });

    const detalle = detalleUsuario.asignaciones
      .filter((a) => a.cantidadAsignada > 0)
      .map((a) => {
        // Una cuota total del proyecto sigue en curso mientras el proyecto avanza:
        // solo las cuotas del mes cuentan como incumplidas.
        // Antes una cuota total sin terminar salía "Cumplida" en el PDF. Ahora
        // solo se juzga incumplida cuando su periodo ya terminó.
        const sinEjecucion = a.estado === 'SIN_EJECUCION';
        const incumplida = sinEjecucion || a.estado === 'INCUMPLIDA';
        return {
          metaId: a.metaId,
          metaNombre: a.metaNombre,
          unidadMedida: a.unidadMedida,
          cantidadAsignada: a.cantidadAsignada,
          ejecutado: a.ejecutado,
          cumplimientoPorcentaje: a.cumplimientoPorcentaje,
          sinEjecucion,
          incumplida,
          estado: a.estado,
          esperadoAlCorte: a.esperadoAlCorte,
        };
      });

    return {
      usuario: detalleUsuario.usuario,
      anio,
      mes,
      metasConCuota: detalle.length,
      fallosSinEjecucion: detalle.filter((d) => d.sinEjecucion).length,
      incumplimientos: detalle.filter((d) => d.incumplida).length,
      detalle,
    };
  }

  /**
   * @param corte Mes evaluado. Una cuota mensual mide solo su mes; una cuota
   * total mide lo ejecutado desde el inicio hasta el fin del mes de corte.
   */
  private async enriquecerAsignacion(
    asig: AsignacionMeta,
    proyecto: FechasProyecto,
    corte?: { anio: number; mes: number },
  ): Promise<RespuestaAsignacionMetaDto> {
    const proyectoId = proyecto.id;
    const anio = asig.metaPeriodo?.anio;
    const mes = asig.metaPeriodo?.mes;
    const opciones: OpcionesRangoJornada | undefined =
      anio != null && mes != null
        ? { anio, mes }
        : corte
          ? { hasta: rangoMes(corte.anio, corte.mes).hasta }
          : undefined;

    const [ejecutado, conteoJornadas, beneficiariosAtendidos, enRevision] =
      await Promise.all([
        sumarEjecutadoPorMetaYUsuario(
          this.jornadaRepository,
          asig.meta.id,
          asig.usuario.id,
          opciones,
        ),
        this.contarJornadasMetaUsuario(
          proyectoId,
          asig.meta.id,
          asig.usuario.id,
          opciones,
        ),
        this.contarBeneficiariosMetaUsuario(
          proyectoId,
          asig.meta.id,
          asig.usuario.id,
          opciones,
        ),
        this.contarEnRevisionMetaUsuario(
          proyectoId,
          asig.meta.id,
          asig.usuario.id,
          opciones,
        ),
      ]);

    // Cuotas viejas se guardaron con decimales (7.35) por el reparto anterior.
    // Se evalúan y muestran en entero: no existe media jornada.
    const cantidadAsignada = Math.round(Number(asig.cantidadAsignada));
    const cumplimientoPorcentaje =
      cantidadAsignada > 0
        ? Math.round((ejecutado / cantidadAsignada) * 1000) / 10
        : 0;

    // Cuota del mes: su mes, recortado a las fechas del proyecto (si el
    // proyecto termina el 18, el mes se mide del 1 al 18). Cuota total: la
    // vigencia del proyecto.
    const inicioProyecto = fechaIso(proyecto.fechaInicio);
    const finProyecto = fechaIso(proyecto.fechaFin);
    let periodo: { desde: string | null; hasta: string | null };
    if (anio != null && mes != null) {
      const delMes = rangoMes(anio, mes);
      periodo = {
        desde:
          inicioProyecto && inicioProyecto > delMes.desde
            ? inicioProyecto
            : delMes.desde,
        hasta:
          finProyecto && finProyecto < delMes.hasta
            ? finProyecto
            : delMes.hasta,
      };
    } else {
      periodo = { desde: inicioProyecto, hasta: finProyecto };
    }
    const hoy = hoyIso();
    const finConsultado = corte
      ? rangoMes(corte.anio, corte.mes).hasta
      : periodo.hasta;
    const fechaCorte =
      finConsultado && finConsultado < hoy ? finConsultado : hoy;
    const { esperadoAlCorte, estado } = evaluarRitmoCuota({
      cantidad: cantidadAsignada,
      ejecutado,
      desde: periodo.desde,
      hasta: periodo.hasta,
      corte: fechaCorte,
      hoy,
    });

    return {
      id: asig.id,
      metaId: asig.meta.id,
      metaNombre: asig.meta.nombre,
      unidadMedida: asig.meta.unidadMedida,
      metaPeriodoId: asig.metaPeriodo?.id ?? null,
      anio: anio ?? null,
      mes: mes ?? null,
      usuario: {
        id: asig.usuario.id,
        nombreCompleto: asig.usuario.nombreCompleto,
        correo: asig.usuario.correo,
      },
      cantidadAsignada,
      ejecutado,
      cumplimientoPorcentaje,
      conteoJornadas,
      beneficiariosAtendidos,
      enRevision,
      esperadoAlCorte,
      estado,
      notas: asig.notas,
    };
  }

  private async fechasProyecto(proyectoId: string): Promise<FechasProyecto> {
    const proyecto = await this.proyectoRepository.findOne({
      where: { id: proyectoId },
      select: { id: true, fechaInicio: true, fechaFin: true },
    });
    if (!proyecto) {
      throw new NotFoundException(`Proyecto ${proyectoId} no encontrado`);
    }
    return proyecto;
  }

  private async cargarProyectoConPersonal(
    proyectoId: string,
  ): Promise<Proyecto> {
    const proyecto = await this.proyectoRepository.findOne({
      where: { id: proyectoId },
      relations: { personal: true },
    });
    if (!proyecto) {
      throw new NotFoundException(`Proyecto ${proyectoId} no encontrado`);
    }
    return proyecto;
  }

  private async asegurarProyecto(proyectoId: string): Promise<void> {
    const existe = await this.proyectoRepository.exists({
      where: { id: proyectoId },
    });
    if (!existe) {
      throw new NotFoundException(`Proyecto ${proyectoId} no encontrado`);
    }
  }

  private async cargarMetaDeProyecto(
    metaId: string,
    proyectoId: string,
  ): Promise<Meta> {
    const meta = await this.metaRepository.findOne({
      where: { id: metaId },
      relations: {
        proceso: { subactividad: { actividad: { proyecto: true } } },
      },
    });
    if (!meta) {
      throw new NotFoundException(`Meta ${metaId} no encontrada`);
    }
    const pid = meta.proceso?.subactividad?.actividad?.proyecto?.id;
    if (pid !== proyectoId) {
      throw new BadRequestException(
        'La meta no pertenece al proyecto indicado',
      );
    }
    return meta;
  }

  private async contarJornadasMetaUsuario(
    proyectoId: string,
    metaId: string,
    usuarioId: string,
    rango?: OpcionesRangoJornada,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.meta_id = :metaId', { metaId })
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .andWhere('jornada.estado_funcional = :aprobado', {
        aprobado: EstadoFuncional.APROBADO,
      });
    this.aplicarRango(qb, rango);
    return qb.getCount();
  }

  /** Jornadas de la meta enviadas y esperando aprobación. */
  private async contarEnRevisionMetaUsuario(
    proyectoId: string,
    metaId: string,
    usuarioId: string,
    rango?: OpcionesRangoJornada,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.meta_id = :metaId', { metaId })
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .andWhere('jornada.estado_funcional = :enRevision', {
        enRevision: EstadoFuncional.EN_REVISION,
      });
    this.aplicarRango(qb, rango);
    return qb.getCount();
  }

  private async contarBeneficiariosMetaUsuario(
    proyectoId: string,
    metaId: string,
    usuarioId: string,
    rango?: OpcionesRangoJornada,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .innerJoin('jornada.beneficiarios', 'b')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.meta_id = :metaId', { metaId })
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('COUNT(DISTINCT b.id)', 'total');
    this.aplicarRango(qb, rango);
    const raw = await qb.getRawOne<{ total: string }>();
    return Number(raw?.total ?? 0);
  }

  private async contarJornadasUsuario(
    usuarioId: string,
    proyectoId?: string,
    anio?: number,
    mes?: number,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      });
    if (proyectoId) {
      qb.andWhere('jornada.proyecto_id = :proyectoId', { proyectoId });
    }
    this.aplicarPeriodo(qb, anio, mes);
    return qb.getCount();
  }

  private async contarBeneficiariosUsuario(
    usuarioId: string,
    proyectoId?: string,
    anio?: number,
    mes?: number,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .innerJoin('jornada.beneficiarios', 'b')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('COUNT(DISTINCT b.id)', 'total');
    if (proyectoId) {
      qb.andWhere('jornada.proyecto_id = :proyectoId', { proyectoId });
    }
    this.aplicarPeriodo(qb, anio, mes);
    const raw = await qb.getRawOne<{ total: string }>();
    return Number(raw?.total ?? 0);
  }

  private async contarVeredasUsuario(
    proyectoId: string,
    usuarioId: string,
    anio?: number,
    mes?: number,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.proyecto_id = :proyectoId', { proyectoId })
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.vereda_id IS NOT NULL')
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('COUNT(DISTINCT jornada.vereda_id)', 'total');
    this.aplicarPeriodo(qb, anio, mes);
    const raw = await qb.getRawOne<{ total: string }>();
    return Number(raw?.total ?? 0);
  }

  private async contarVeredasUsuarioGlobal(
    usuarioId: string,
    anio?: number,
    mes?: number,
  ): Promise<number> {
    const qb = this.jornadaRepository
      .createQueryBuilder('jornada')
      .where(sqlSoloEjecucion('jornada'))
      .andWhere('jornada.tecnico_responsable_id = :usuarioId', { usuarioId })
      .andWhere('jornada.vereda_id IS NOT NULL')
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .select('COUNT(DISTINCT jornada.vereda_id)', 'total');
    this.aplicarPeriodo(qb, anio, mes);
    const raw = await qb.getRawOne<{ total: string }>();
    return Number(raw?.total ?? 0);
  }

  async generarPdfReporte(
    filtros: FiltrosProductividadDto,
    generadoPor?: string,
    usuario?: Usuario,
  ): Promise<Buffer> {
    const anio = filtros.anio ?? new Date().getFullYear();
    const mes = filtros.mes ?? new Date().getMonth() + 1;

    let ranking: ProductividadPersonaDto[];
    let proyectoNombre: string | null = null;

    if (filtros.proyectoId) {
      if (usuario) {
        await this.alcanceTerritorialService.assertProyectoVisible(
          usuario,
          filtros.proyectoId,
        );
      }
      const proyecto = await this.proyectoRepository.findOne({
        where: { id: filtros.proyectoId },
        select: { id: true, nombre: true },
      });
      if (!proyecto) {
        throw new NotFoundException(
          `Proyecto ${filtros.proyectoId} no encontrado`,
        );
      }
      proyectoNombre = proyecto.nombre;
      ranking = await this.productividadProyecto(
        filtros.proyectoId,
        { anio, mes },
        usuario,
      );
    } else {
      ranking = await this.cumplimientoEquipoGlobal(
        anio,
        mes,
        undefined,
        undefined,
        usuario,
      );
    }

    return generarPdfReporteEvaluaciones({
      anio,
      mes,
      nombreMes: NOMBRES_MES[mes - 1] ?? String(mes),
      proyectoNombre,
      generadoPor,
      filas: ordenarPorRitmo(ranking).map((r, i) => ({
        puesto: i + 1,
        nombreCompleto: r.nombreCompleto,
        proyectoNombre: filtros.proyectoId ? null : r.proyectoNombre,
        ejecutado: r.ejecutado,
        cantidadAsignada: r.cantidadAsignada,
        esperadoAlCorte: r.esperadoAlCorte,
        cumplimientoPorcentaje: r.cumplimientoPorcentaje,
        conteoJornadas: r.conteoJornadas,
        jornadasAprobadas: r.jornadasAprobadas,
        beneficiariosAtendidos: r.beneficiariosAtendidos,
        veredasCubiertas: r.veredasCubiertas,
        jornadasConEvidencia: r.jornadasConEvidencia,
        rechazosRevision: r.rechazosRevision ?? 0,
      })),
    });
  }

  async generarPdfFicha(
    usuarioId: string,
    filtros: FiltrosProductividadDto,
    generadoPor?: string,
  ): Promise<Buffer> {
    const anio = filtros.anio ?? new Date().getFullYear();
    const mes = filtros.mes ?? new Date().getMonth() + 1;

    const [detalle, desviaciones, proyecto] = await Promise.all([
      this.productividadUsuario(usuarioId, { ...filtros, anio, mes }),
      this.desviacionesVsPlaneacion(usuarioId, { ...filtros, anio, mes }),
      filtros.proyectoId
        ? this.proyectoRepository.findOne({
            where: { id: filtros.proyectoId },
            select: { id: true, nombre: true },
          })
        : Promise.resolve(null),
    ]);

    return generarPdfFichaIndividual({
      nombreCompleto: detalle.usuario.nombreCompleto,
      correo: detalle.usuario.correo,
      anio,
      mes,
      nombreMes: NOMBRES_MES[mes - 1] ?? String(mes),
      proyectoNombre: proyecto?.nombre ?? null,
      generadoPor,
      cumplimientoPromedio: detalle.cumplimientoPromedio,
      totalAsignado: detalle.totalAsignado,
      totalEjecutado: detalle.totalEjecutado,
      conteoJornadas: detalle.conteoJornadas,
      beneficiariosAtendidos: detalle.beneficiariosAtendidos,
      veredasCubiertas: detalle.veredasCubiertas,
      rechazosRevision: detalle.rechazosRevision ?? 0,
      asignaciones: detalle.asignaciones.map((a) => ({
        metaNombre: a.metaNombre,
        unidadMedida: a.unidadMedida,
        periodo:
          a.anio != null && a.mes != null
            ? `${NOMBRES_MES[a.mes - 1] ?? a.mes} ${a.anio}`
            : 'Total',
        cantidadAsignada: a.cantidadAsignada,
        ejecutado: a.ejecutado,
        cumplimientoPorcentaje: a.cumplimientoPorcentaje,
      })),
      desviaciones: {
        metasConCuota: desviaciones.metasConCuota,
        fallosSinEjecucion: desviaciones.fallosSinEjecucion,
        incumplimientos: desviaciones.incumplimientos,
        detalle: desviaciones.detalle.map((d) => ({
          metaNombre: d.metaNombre,
          unidadMedida: d.unidadMedida,
          cantidadAsignada: d.cantidadAsignada,
          ejecutado: d.ejecutado,
          cumplimientoPorcentaje: d.cumplimientoPorcentaje,
          sinEjecucion: d.sinEjecucion,
          incumplida: d.incumplida,
          estado: d.estado,
          esperadoAlCorte: d.esperadoAlCorte,
        })),
      },
    });
  }

  private aplicarPeriodo(
    qb: ReturnType<Repository<Jornada>['createQueryBuilder']>,
    anio?: number | null,
    mes?: number | null,
  ): void {
    if (anio != null && mes != null) {
      this.aplicarRango(qb, { anio, mes });
    }
  }

  private aplicarRango(
    qb: ReturnType<Repository<Jornada>['createQueryBuilder']>,
    rango?: OpcionesRangoJornada,
  ): void {
    if (rango?.anio != null && rango?.mes != null) {
      const { desde, hasta } = rangoMes(rango.anio, rango.mes);
      qb.andWhere('jornada.fecha >= :inicioPeriodo', {
        inicioPeriodo: desde,
      }).andWhere('jornada.fecha <= :finPeriodo', { finPeriodo: hasta });
    } else if (rango?.hasta) {
      qb.andWhere('jornada.fecha <= :finPeriodo', { finPeriodo: rango.hasta });
    }
  }

  /**
   * Cuotas que se evalúan en un mes: las mensuales de ese mes y, solo en metas
   * que NO están divididas por meses en el Plan, la cuota de todo el proyecto
   * (medida con lo acumulado hasta el fin del mes). En metas divididas por
   * meses la cuota de todo el proyecto ya no cuenta: se reparte por mes y el
   * total es la suma de los meses. Sin mes se devuelven todas las vigentes.
   */
  private async asignacionesDelPeriodo(
    filtro: { proyectoId?: string; usuarioId?: string },
    anio?: number,
    mes?: number,
  ): Promise<RespuestaAsignacionMetaDto[]> {
    return (await this.cargarAsignaciones(filtro, anio, mes)).vigentes;
  }

  private async cargarAsignaciones(
    filtro: { proyectoId?: string; usuarioId?: string },
    anio?: number,
    mes?: number,
  ): Promise<{
    vigentes: RespuestaAsignacionMetaDto[];
    otrosMeses: CuotaOtrosMesesDto[];
  }> {
    const qb = this.asignacionRepository
      .createQueryBuilder('asig')
      .innerJoinAndSelect('asig.meta', 'meta')
      .innerJoinAndSelect('meta.proceso', 'proceso')
      .innerJoinAndSelect('proceso.subactividad', 'sub')
      .innerJoinAndSelect('sub.actividad', 'actividad')
      .innerJoinAndSelect('actividad.proyecto', 'proyecto')
      .innerJoinAndSelect('asig.usuario', 'usuario')
      .leftJoinAndSelect('asig.metaPeriodo', 'periodo');
    if (filtro.proyectoId) {
      qb.andWhere('proyecto.id = :proyectoId', {
        proyectoId: filtro.proyectoId,
      });
    }
    if (filtro.usuarioId) {
      qb.andWhere('usuario.id = :usuarioId', { usuarioId: filtro.usuarioId });
    }
    const todas = await qb.getMany();
    const divididas = await this.metasDivididasPorMes([
      ...new Set(todas.map((a) => a.meta.id)),
    ]);

    const corte = anio != null && mes != null ? { anio, mes } : undefined;
    const clave = (a: AsignacionMeta) => `${a.meta.id}:${a.usuario.id}`;
    const totalesValidas = todas.filter(
      (a) => !a.metaPeriodo && !divididas.has(a.meta.id),
    );
    let vigentes: AsignacionMeta[];
    const otrosMeses: CuotaOtrosMesesDto[] = [];
    if (corte) {
      const mensuales = todas.filter(
        (a) => a.metaPeriodo?.anio === anio && a.metaPeriodo?.mes === mes,
      );
      const conMensual = new Set(mensuales.map(clave));
      vigentes = [
        ...mensuales,
        ...totalesValidas.filter((a) => !conMensual.has(clave(a))),
      ];

      // Metas por mes donde la persona tiene cuota en otros meses pero no en
      // este: se listan para que no "desaparezcan" de su ficha.
      const porMeta = new Map<string, CuotaOtrosMesesDto>();
      for (const a of todas) {
        if (!a.metaPeriodo || conMensual.has(clave(a))) continue;
        const k = clave(a);
        const item = porMeta.get(k) ?? {
          metaId: a.meta.id,
          metaNombre: a.meta.nombre,
          unidadMedida: a.meta.unidadMedida,
          meses: [],
        };
        item.meses.push({
          anio: a.metaPeriodo.anio,
          mes: a.metaPeriodo.mes,
          cantidad: Math.round(Number(a.cantidadAsignada)),
        });
        porMeta.set(k, item);
      }
      for (const item of porMeta.values()) {
        item.meses.sort((x, y) => x.anio - y.anio || x.mes - y.mes);
        otrosMeses.push(item);
      }
    } else {
      vigentes = [...todas.filter((a) => a.metaPeriodo), ...totalesValidas];
    }

    const enriquecidas = await Promise.all(
      vigentes.map((a) =>
        this.enriquecerAsignacion(
          a,
          a.meta.proceso.subactividad.actividad.proyecto,
          corte,
        ),
      ),
    );
    return { vigentes: enriquecidas, otrosMeses };
  }

  /** Metas (de la lista) que tienen desglose mensual en el Plan. */
  private async metasDivididasPorMes(metaIds: string[]): Promise<Set<string>> {
    if (!metaIds.length) return new Set();
    const filas = await this.periodoRepository.query<Array<{ metaId: string }>>(
      `SELECT DISTINCT meta_id AS "metaId" FROM meta_periodos WHERE meta_id = ANY($1::uuid[])`,
      [metaIds],
    );
    return new Set(filas.map((f) => f.metaId));
  }
}
