import { FaseFormulario } from '../formularios/enums/fase-formulario.enum';
import { esLineaBase } from './utils/fase-jornada';
import { leerDataUrl, valorLegibleAdjunto } from '../common/utils/data-url';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository, SelectQueryBuilder } from 'typeorm';
import { randomUUID } from 'crypto';
import { Actividad } from '../actividades/entities/actividad.entity';
import { Meta } from '../actividades/entities/meta.entity';
import { Subactividad } from '../actividades/entities/subactividad.entity';
import { Asociacion } from '../asociaciones/entities/asociacion.entity';
import { Beneficiario } from '../beneficiarios/entities/beneficiario.entity';
import {
  CronologiaService,
  detalleConOrigen,
} from '../cronologia/cronologia.service';
import { Evidencia } from '../evidencias/entities/evidencia.entity';
import { TipoEvidencia } from '../evidencias/enums/tipo-evidencia.enum';
import { EnvioFormulario } from '../formularios/entities/envio-formulario.entity';
import { CampoFormulario } from '../formularios/entities/campo-formulario.entity';
import { PlantillaFormulario } from '../formularios/entities/plantilla-formulario.entity';
import { RespuestaFormulario } from '../formularios/entities/respuesta-formulario.entity';
import { TipoPlantilla } from '../formularios/enums/tipo-plantilla.enum';
import { TipoCampo } from '../formularios/enums/tipo-campo.enum';
import { Geocerca } from '../proyectos/entities/geocerca.entity';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { EstadoProyecto } from '../proyectos/enums/estado-proyecto.enum';
import { AlcanceTerritorialService } from '../usuarios/alcance-territorial.service';
import {
  usuarioEsCoordinacion,
  usuarioSoloJornadasAsignadas,
  usuarioTieneAccesoTotal,
} from '../usuarios/utils/permisos-usuario';
import { Municipio } from '../territorios/entities/municipio.entity';
import { Vereda } from '../territorios/entities/vereda.entity';
import { Usuario } from '../usuarios/entities/usuario.entity';
import {
  ActividadJornadaDto,
  ActualizarJornadaDto,
  CambiarFechaJornadaDto,
  AgregarBeneficiariosDto,
  AgregarMiembroEquipoDto,
  CambiarEstadoJornadaDto,
  CrearJornadaDto,
} from './dto/jornada.dto';
import {
  ActualizarAsistenteJornadaDto,
  CrearAsistenteJornadaDto,
  GuardarAsistenciaJornadaDto,
  RespuestaAsistenteJornadaDto,
} from './dto/asistencia-jornada.dto';
import { FiltrosJornadaDto } from './dto/filtros-jornada.dto';
import {
  ResumenJornadaDto,
  RespuestaCrearJornadasDto,
  RespuestaHermanoGrupoDto,
  RespuestaJornadaDto,
  RespuestaPaginadaJornadasDto,
} from './dto/respuesta-jornada.dto';
import { JornadaActividad } from './entities/jornada-actividad.entity';
import { JornadaAsistente } from './entities/jornada-asistente.entity';
import { Jornada } from './entities/jornada.entity';
import { EstadoEjecucionJornada } from './enums/estado-ejecucion-jornada.enum';
import { EstadoJornada } from './enums/estado-jornada.enum';
import { TipoJornada } from './enums/tipo-jornada.enum';
import { estadoEditable } from '../common/workflow/maquina-estados';
import {
  aHermanoGrupo,
  aResumenJornada,
  aRespuestaJornada,
  aRespuestaPaginadaJornadas,
} from './utils/serializar-jornada';
import { sumarEjecutadoPorMeta } from './utils/calcular-ejecutado-meta';
import { generarPdfAsistenciaJornada } from './utils/generar-pdf-asistencia';
import {
  etiquetaTipoOracion,
  fechaDdMmAaaa,
  generarPdfReporteJornada,
  numeroConMiles,
  type CampoReporte,
  type EnvioReporte,
} from './utils/generar-pdf-reporte-jornada';
import {
  SituacionJornada,
  sqlSituacionJornada,
} from './utils/situacion-jornada';
import { leerPuntoGps } from '../beneficiarios/utils/ubicacion-beneficiario';

/** Tope de jornadas en una descarga de lo filtrado (igual que el ZIP). */
const LIMITE_IDS_FILTRADAS = 5000;

interface JornadaResumida {
  id: string;
  fecha: string;
  nombre: string | null;
}

export interface ResumenJornadas {
  /** Jornadas que cumplen los filtros, sin contar canceladas. */
  total: number;
  porSituacion: Record<SituacionJornada, number>;
  /** Planificadas cuya fecha ya pasó y siguen sin trabajo de campo. */
  planificadasVencidas: number;
  /** Agentes distintos con jornadas (sin canceladas). */
  agentes: number;
  proxima: JornadaResumida | null;
  ultimaAprobada: JornadaResumida | null;
}

const TRANSICIONES_VALIDAS: Partial<Record<EstadoJornada, EstadoJornada[]>> = {
  [EstadoJornada.PLANIFICADA]: [
    EstadoJornada.EN_PROGRESO,
    EstadoJornada.CANCELADA,
  ],
  [EstadoJornada.EN_PROGRESO]: [
    EstadoJornada.COMPLETADA,
    EstadoJornada.CANCELADA,
  ],
};

@Injectable()
export class JornadasService {
  constructor(
    @InjectRepository(Jornada)
    private readonly jornadaRepository: Repository<Jornada>,
    @InjectRepository(JornadaActividad)
    private readonly jornadaActividadRepository: Repository<JornadaActividad>,
    @InjectRepository(JornadaAsistente)
    private readonly asistenteRepository: Repository<JornadaAsistente>,
    @InjectRepository(Meta)
    private readonly metaRepository: Repository<Meta>,
    @InjectRepository(Proyecto)
    private readonly proyectoRepository: Repository<Proyecto>,
    @InjectRepository(Geocerca)
    private readonly geocercaRepository: Repository<Geocerca>,
    @InjectRepository(Actividad)
    private readonly actividadRepository: Repository<Actividad>,
    @InjectRepository(Subactividad)
    private readonly subactividadRepository: Repository<Subactividad>,
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(EnvioFormulario)
    private readonly envioRepository: Repository<EnvioFormulario>,
    @InjectRepository(PlantillaFormulario)
    private readonly plantillaRepository: Repository<PlantillaFormulario>,
    @InjectRepository(RespuestaFormulario)
    private readonly respuestaRepository: Repository<RespuestaFormulario>,
    @InjectRepository(Evidencia)
    private readonly evidenciaRepository: Repository<Evidencia>,
    private readonly cronologiaService: CronologiaService,
    private readonly alcanceTerritorialService: AlcanceTerritorialService,
    private readonly dataSource: DataSource,
  ) {}

  async crear(
    dto: CrearJornadaDto,
    usuarioActual: Usuario,
  ): Promise<RespuestaCrearJornadasDto> {
    const proyecto = await this.proyectoRepository.findOne({
      where: { id: dto.proyectoId },
      relations: { personal: true },
    });

    if (!proyecto) {
      throw new NotFoundException(`Proyecto ${dto.proyectoId} no encontrado`);
    }

    await this.assertPuedeOperarProyecto(usuarioActual, proyecto.id);

    if (proyecto.estado !== EstadoProyecto.ACTIVO) {
      throw new BadRequestException(
        'Solo se pueden crear jornadas en proyectos ACTIVOS',
      );
    }

    this.validarFechaDentroDelProyecto(dto.fecha, proyecto);

    if (!dto.metaId && (!dto.actividades || dto.actividades.length === 0)) {
      throw new BadRequestException(
        'Debe seleccionar una meta del plan para vincular formularios en campo',
      );
    }

    const tecnicoIds = this.resolverTecnicoIds(dto, usuarioActual);
    const tecnicos = await this.usuarioRepository.find({
      where: { id: In(tecnicoIds) },
    });
    if (tecnicos.length !== tecnicoIds.length) {
      throw new NotFoundException(
        'Uno o más usuarios técnicos no fueron encontrados',
      );
    }

    const personalIds = new Set((proyecto.personal ?? []).map((u) => u.id));
    if (dto.tecnicoResponsableIds?.length) {
      const fueraDePersonal = tecnicoIds.filter((id) => !personalIds.has(id));
      if (fueraDePersonal.length > 0) {
        throw new BadRequestException(
          'Solo se pueden asignar agentes que pertenezcan al personal del proyecto',
        );
      }
    }

    if (dto.metaId) {
      const meta = await this.metaRepository.findOne({
        where: { id: dto.metaId },
        relations: {
          proceso: { subactividad: { actividad: { proyecto: true } } },
        },
      });

      if (!meta) {
        throw new NotFoundException(`Meta ${dto.metaId} no encontrada`);
      }

      if (meta.proceso.subactividad.actividad.proyecto.id !== dto.proyectoId) {
        throw new BadRequestException(
          'La meta no pertenece al proyecto indicado',
        );
      }
    }

    const lineas =
      dto.actividades && dto.actividades.length > 0
        ? await this.validarActividadesJornada(dto.proyectoId, dto.actividades)
        : [];

    const plantilla = await this.resolverPlantillaOpcional(
      dto.plantillaFormularioId,
    );
    const tipoJornada = plantilla
      ? plantilla.tipoPlantilla === TipoPlantilla.GRUPAL
        ? TipoJornada.GRUPAL
        : TipoJornada.INDIVIDUAL
      : (dto.tipo ?? TipoJornada.INDIVIDUAL);

    this.validarAsignacionExclusiva(dto.beneficiarioIds, dto.asociacionIds);

    const lugar = await this.resolverLugarJornada(
      dto.proyectoId,
      dto.veredaId,
      dto.geocercaId,
      dto.municipioId,
    );

    const participantes = await this.resolverParticipantesDeProyecto(
      dto.proyectoId,
      dto.beneficiarioIds,
      dto.asociacionIds,
    );

    // Se crea una jornada independiente por cada beneficiario o asociación.
    const asignaciones: {
      beneficiarios: Beneficiario[];
      asociaciones: Asociacion[];
    }[] = [
      ...participantes.beneficiarios.map((beneficiario) => ({
        beneficiarios: [beneficiario],
        asociaciones: [],
      })),
      ...participantes.asociaciones.map((asociacion) => ({
        beneficiarios: [],
        asociaciones: [asociacion],
      })),
    ];

    const grupoJornadaId =
      tecnicoIds.length * asignaciones.length > 1 ? randomUUID() : null;
    const tecnicosPorId = new Map(tecnicos.map((t) => [t.id, t]));

    const idsGuardados = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Jornada);
      const creadas: string[] = [];

      for (const tecnicoId of tecnicoIds) {
        for (const asignacion of asignaciones) {
          const tecnico = tecnicosPorId.get(tecnicoId)!;
          const jornada = repo.create({
            fecha: new Date(dto.fecha),
            nombre: dto.nombre?.trim() ? dto.nombre.trim() : null,
            observaciones: dto.observaciones,
            latitud: dto.latitud,
            longitud: dto.longitud,
            tipo: tipoJornada,
            requiereRevision: dto.requiereRevision ?? true,
            proyecto: { id: dto.proyectoId },
            meta: dto.metaId ? ({ id: dto.metaId } as Meta) : null,
            plantillaFormulario: plantilla
              ? ({ id: plantilla.id } as PlantillaFormulario)
              : null,
            vereda: lugar.vereda,
            municipio: lugar.municipio,
            geocerca: lugar.geocerca,
            tecnicoResponsable: { id: tecnicoId },
            tecnicoResponsableNombre: tecnico.nombreCompleto,
            equipo: [{ id: tecnicoId }],
            jornadaActividades: lineas.map((linea) =>
              manager.getRepository(JornadaActividad).create({ ...linea }),
            ),
            grupoJornadaId,
            beneficiarios: asignacion.beneficiarios,
            asociaciones: asignacion.asociaciones,
          });
          const guardada = await repo.save(jornada);
          creadas.push(guardada.id);
        }
      }

      return creadas;
    });

    for (const jornadaId of idsGuardados) {
      await this.cronologiaService.registrar({
        actorId: usuarioActual.id,
        proyectoId: dto.proyectoId,
        accion: 'JORNADA_CREADA',
        entidadTipo: 'jornada',
        entidadId: jornadaId,
        contextoTitulo: {
          nombreJornadaFecha: this.formatoFechaTitulo(dto.fecha),
        },
        detalle: detalleConOrigen('api'),
      });
    }

    const jornadas = await Promise.all(
      idsGuardados.map((id) => this.obtenerUna(id)),
    );

    return { grupoJornadaId, jornadas };
  }

  private async resolverLugarJornada(
    proyectoId: string,
    veredaId?: string | null,
    geocercaId?: string | null,
    municipioId?: string | null,
  ): Promise<{
    vereda: Vereda | null;
    geocerca: Geocerca | null;
    municipio: Municipio | null;
  }> {
    const vereda = veredaId || null;
    const geocerca = geocercaId || null;
    const municipio = municipioId || null;

    if (geocerca && (vereda || municipio)) {
      throw new BadRequestException(
        'La geocerca no se combina con municipio ni vereda',
      );
    }

    if (!geocerca && !vereda && !municipio) {
      throw new BadRequestException(
        'La jornada debe ligarse a un municipio, una vereda o una geocerca del proyecto',
      );
    }

    if (geocerca) {
      const encontrada = await this.geocercaRepository.findOne({
        where: { id: geocerca, proyectoId },
      });
      if (!encontrada) {
        throw new BadRequestException(
          'La geocerca no pertenece a este proyecto',
        );
      }
      return {
        vereda: null,
        geocerca: { id: geocerca } as Geocerca,
        municipio: null,
      };
    }

    if (municipio) {
      const pertenece = await this.proyectoRepository
        .createQueryBuilder('proyecto')
        .innerJoin('proyecto.municipios', 'municipio')
        .where('proyecto.id = :proyectoId', { proyectoId })
        .andWhere('municipio.id = :municipioId', { municipioId: municipio })
        .getCount();
      if (!pertenece) {
        throw new BadRequestException(
          'El municipio no está asignado a este proyecto',
        );
      }
    }

    return {
      vereda: vereda ? ({ id: vereda } as Vereda) : null,
      geocerca: null,
      municipio: municipio ? ({ id: municipio } as Municipio) : null,
    };
  }

  private resolverTecnicoIds(
    dto: CrearJornadaDto,
    usuarioActual: Usuario,
  ): string[] {
    if (dto.tecnicoResponsableIds?.length) {
      return [...new Set(dto.tecnicoResponsableIds)];
    }
    return [dto.tecnicoResponsableId ?? usuarioActual.id];
  }

  private validarAsignacionExclusiva(
    beneficiarioIds?: string[],
    asociacionIds?: string[],
  ): void {
    const tieneBeneficiarios = (beneficiarioIds?.length ?? 0) > 0;
    const tieneAsociaciones = (asociacionIds?.length ?? 0) > 0;

    if (!tieneBeneficiarios && !tieneAsociaciones) {
      throw new BadRequestException(
        'La jornada debe asignarse a un beneficiario o a una asociación del proyecto',
      );
    }

    if (tieneBeneficiarios && tieneAsociaciones) {
      throw new BadRequestException(
        'La jornada se asigna a beneficiarios o a asociaciones y OAM, no a ambos a la vez',
      );
    }
  }

  private async resolverParticipantesDeProyecto(
    proyectoId: string,
    beneficiarioIds?: string[],
    asociacionIds?: string[],
  ): Promise<{
    beneficiarios: Beneficiario[];
    asociaciones: Asociacion[];
  }> {
    const beneficiariosUnicos = [...new Set(beneficiarioIds ?? [])];
    const asociacionesUnicas = [...new Set(asociacionIds ?? [])];

    if (!beneficiariosUnicos.length && !asociacionesUnicas.length) {
      return { beneficiarios: [], asociaciones: [] };
    }

    const proyecto = await this.proyectoRepository.findOne({
      where: { id: proyectoId },
      relations: {
        proyectoBeneficiarios: { beneficiario: true },
        proyectoAsociaciones: { asociacion: true },
      },
    });
    if (!proyecto) {
      throw new NotFoundException(`Proyecto ${proyectoId} no encontrado`);
    }

    const activosBenef = new Map(
      (proyecto.proyectoBeneficiarios ?? [])
        .filter((pb) => pb.estaActivoEnProyecto && pb.beneficiario)
        .map((pb) => [pb.beneficiario.id, pb.beneficiario]),
    );
    const asociados = new Map(
      (proyecto.proyectoAsociaciones ?? [])
        .filter((pa) => pa.asociacion)
        .map((pa) => [pa.asociacion.id, pa.asociacion]),
    );

    if (beneficiariosUnicos.some((id) => !activosBenef.has(id))) {
      throw new BadRequestException(
        'Solo se pueden atender en la jornada beneficiarios activos de este proyecto',
      );
    }
    if (asociacionesUnicas.some((id) => !asociados.has(id))) {
      throw new BadRequestException(
        'Solo se pueden atender en la jornada asociaciones u OAM vinculadas a este proyecto',
      );
    }

    return {
      beneficiarios: beneficiariosUnicos.map((id) => activosBenef.get(id)!),
      asociaciones: asociacionesUnicas.map((id) => asociados.get(id)!),
    };
  }

  private async adjuntarParticipantes(jornadas: Jornada[]): Promise<void> {
    if (!jornadas.length) return;
    const conVinculos = await this.jornadaRepository.find({
      where: { id: In(jornadas.map((j) => j.id)) },
      relations: { beneficiarios: true, asociaciones: true },
      relationLoadStrategy: 'query',
    });
    const porId = new Map(conVinculos.map((j) => [j.id, j]));
    for (const jornada of jornadas) {
      const detalle = porId.get(jornada.id);
      jornada.beneficiarios = detalle?.beneficiarios ?? [];
      jornada.asociaciones = detalle?.asociaciones ?? [];
    }
  }

  async listarCatalogoFormularios(): Promise<
    Array<{
      id: string;
      nombre: string;
      tipoPlantilla: TipoPlantilla;
      version: number;
    }>
  > {
    const plantillas = await this.plantillaRepository.find({
      where: { estaActivo: true, fase: FaseFormulario.EJECUCION },
      select: { id: true, nombre: true, tipoPlantilla: true, version: true },
      order: { nombre: 'ASC' },
    });
    return plantillas.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      tipoPlantilla: p.tipoPlantilla,
      version: p.version,
    }));
  }

  private async resolverPlantillaOpcional(
    plantillaId?: string | null,
    faseEsperada: FaseFormulario = FaseFormulario.EJECUCION,
  ): Promise<PlantillaFormulario | null> {
    if (!plantillaId) return null;
    const plantilla = await this.plantillaRepository.findOne({
      where: { id: plantillaId },
    });
    if (!plantilla) {
      throw new NotFoundException(`Plantilla ${plantillaId} no encontrada`);
    }
    if (!plantilla.estaActivo) {
      throw new BadRequestException(
        'Solo se pueden usar plantillas publicadas',
      );
    }
    if (plantilla.fase !== faseEsperada) {
      throw new BadRequestException(
        faseEsperada === FaseFormulario.EJECUCION
          ? 'Ese formulario es de línea base: se asigna desde la pestaña Línea base del proyecto, no en jornadas de ejecución.'
          : 'Ese formulario es de ejecución: no se puede usar en una jornada de línea base.',
      );
    }
    return plantilla;
  }

  private async mapearHermanosGrupo(
    jornadas: Jornada[],
  ): Promise<Map<string, RespuestaHermanoGrupoDto[]>> {
    const grupoIds = [
      ...new Set(
        jornadas
          .map((j) => j.grupoJornadaId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const porGrupo = new Map<string, RespuestaHermanoGrupoDto[]>();
    if (!grupoIds.length) return porGrupo;

    const hermanas = await this.jornadaRepository.find({
      where: { grupoJornadaId: In(grupoIds) },
      relations: { tecnicoResponsable: true },
    });

    // Nombre del beneficiario de cada hermana, en una sola consulta: sin él
    // la interfaz solo puede rotularlas con el agente (todas iguales).
    const filasBenef: Array<{
      jornada_id: string;
      id: string;
      nombre: string;
    }> = hermanas.length
      ? await this.jornadaRepository.manager.query(
          `SELECT jb.jornada_id, b.id, TRIM(b.nombres || ' ' || b.apellidos) AS nombre
               FROM jornada_beneficiarios jb
               JOIN beneficiarios b ON b.id = jb.beneficiario_id
              WHERE jb.jornada_id = ANY($1)`,
          [hermanas.map((h) => h.id)],
        )
      : [];
    const benefPorJornada = new Map<string, { id: string; nombre: string }[]>();
    for (const fila of filasBenef) {
      const lista = benefPorJornada.get(fila.jornada_id) ?? [];
      lista.push({ id: fila.id, nombre: fila.nombre });
      benefPorJornada.set(fila.jornada_id, lista);
    }

    for (const hermana of hermanas) {
      if (!hermana.grupoJornadaId) continue;
      const lista = porGrupo.get(hermana.grupoJornadaId) ?? [];
      lista.push(aHermanoGrupo(hermana, benefPorJornada.get(hermana.id)));
      porGrupo.set(hermana.grupoJornadaId, lista);
    }
    return porGrupo;
  }

  async listar(
    filtros: FiltrosJornadaDto,
    usuarioActual?: Usuario,
  ): Promise<RespuestaPaginadaJornadasDto> {
    const pagina = filtros.pagina ?? 1;
    const limite = filtros.limite ?? 10;
    const skip = (pagina - 1) * limite;

    // Paginación y conteo sobre la tabla de jornadas sin JOINs (los filtros
    // solo usan columnas propias o EXISTS); el detalle se carga después solo
    // para los ids de la página.
    const query = this.jornadaRepository
      .createQueryBuilder('jornada')
      .select(['jornada.id', 'jornada.fecha'])
      .orderBy('jornada.fecha', 'DESC')
      .addOrderBy('jornada.id', 'DESC');

    if (!(await this.aplicarFiltrosListado(query, filtros, usuarioActual))) {
      return aRespuestaPaginadaJornadas([], 0, pagina, limite);
    }

    const [filasPagina, total] = await query
      .skip(skip)
      .take(limite)
      .getManyAndCount();
    const ids = filasPagina.map((j) => j.id);

    const cargadas = ids.length
      ? await this.jornadaRepository
          .createQueryBuilder('jornada')
          .leftJoinAndSelect('jornada.proyecto', 'proyecto')
          .leftJoinAndSelect('jornada.vereda', 'vereda')
          .leftJoinAndSelect('jornada.municipio', 'municipio')
          .leftJoinAndSelect('jornada.geocerca', 'geocerca')
          .leftJoinAndSelect('jornada.meta', 'meta')
          .leftJoinAndSelect('meta.proceso', 'proceso')
          .leftJoinAndSelect('proceso.subactividad', 'subactividad')
          .leftJoinAndSelect('subactividad.actividad', 'actividad')
          .leftJoinAndSelect('jornada.jornadaActividades', 'ja')
          .leftJoinAndSelect('ja.actividad', 'actividadJa')
          .leftJoinAndSelect('ja.subactividad', 'subactividadJa')
          .leftJoinAndSelect('jornada.tecnicoResponsable', 'tecnico')
          .leftJoinAndSelect(
            'jornada.plantillaFormulario',
            'plantillaFormulario',
          )
          .where('jornada.id IN (:...ids)', { ids })
          .addOrderBy('ja.orden', 'ASC')
          .getMany()
      : [];
    const porId = new Map(cargadas.map((j) => [j.id, j]));
    const jornadas = ids
      .map((id) => porId.get(id))
      .filter((j): j is Jornada => !!j);
    await this.adjuntarParticipantes(jornadas);
    const hermanosPorGrupo = await this.mapearHermanosGrupo(jornadas);
    const datos = jornadas.map((j) =>
      aRespuestaJornada(j, {
        grupo: j.grupoJornadaId
          ? hermanosPorGrupo.get(j.grupoJornadaId)
          : undefined,
      }),
    );
    return aRespuestaPaginadaJornadas(datos, total, pagina, limite);
  }

  /**
   * Aplica los filtros del listado sobre la tabla de jornadas (sin JOINs: solo
   * columnas propias o EXISTS). Devuelve false si el usuario no ve ningún
   * proyecto y la consulta no debe ejecutarse.
   */
  private async aplicarFiltrosListado(
    query: SelectQueryBuilder<Jornada>,
    filtros: FiltrosJornadaDto,
    usuarioActual: Usuario | undefined,
    opciones: { ignorarSituaciones?: boolean } = {},
  ): Promise<boolean> {
    const fase = filtros.fase ?? FaseFormulario.EJECUCION;
    if (fase !== 'TODAS') {
      query.andWhere('jornada.fase = :fase', { fase });
    }

    if (filtros.proyectoId) {
      query.andWhere('jornada.proyecto_id = :proyectoId', {
        proyectoId: filtros.proyectoId,
      });
    }

    // Una jornada pertenece a actividad/subactividad por su meta (meta ->
    // proceso -> subactividad -> actividad) o por la tabla jornada_actividades.
    if (filtros.actividadId) {
      query.andWhere(
        `(EXISTS (SELECT 1 FROM jornada_actividades jax WHERE jax.jornada_id = jornada.id AND jax.actividad_id = :actividadId)
          OR EXISTS (SELECT 1 FROM metas mfa
            JOIN procesos pfa ON pfa.id = mfa.proceso_id
            JOIN subactividades sfa ON sfa.id = pfa.subactividad_id
            WHERE mfa.id = jornada.meta_id AND sfa.actividad_id = :actividadId))`,
        { actividadId: filtros.actividadId },
      );
    }

    if (filtros.subactividadId) {
      query.andWhere(
        `(EXISTS (SELECT 1 FROM jornada_actividades jas WHERE jas.jornada_id = jornada.id AND jas.subactividad_id = :subactividadId)
          OR EXISTS (SELECT 1 FROM metas mfs
            JOIN procesos pfs ON pfs.id = mfs.proceso_id
            WHERE mfs.id = jornada.meta_id AND pfs.subactividad_id = :subactividadId))`,
        { subactividadId: filtros.subactividadId },
      );
    }

    if (filtros.procesoId) {
      query.andWhere(
        'EXISTS (SELECT 1 FROM metas mfp WHERE mfp.id = jornada.meta_id AND mfp.proceso_id = :procesoId)',
        { procesoId: filtros.procesoId },
      );
    }

    if (filtros.estado) {
      query.andWhere('jornada.estado = :estado', { estado: filtros.estado });
    }

    if (!opciones.ignorarSituaciones && filtros.situaciones?.length) {
      query.andWhere(`${sqlSituacionJornada('jornada')} IN (:...situaciones)`, {
        situaciones: filtros.situaciones,
      });
    }

    if (filtros.fechaDesde) {
      query.andWhere('jornada.fecha >= :fechaDesde', {
        fechaDesde: filtros.fechaDesde,
      });
    }

    if (filtros.fechaHasta) {
      query.andWhere('jornada.fecha <= :fechaHasta', {
        fechaHasta: filtros.fechaHasta,
      });
    }

    if (filtros.usuarioId) {
      query.andWhere(
        '(jornada.tecnico_responsable_id = :usuarioId OR EXISTS (SELECT 1 FROM jornada_equipo je WHERE je.jornada_id = jornada.id AND je.usuario_id = :usuarioId))',
        { usuarioId: filtros.usuarioId },
      );
    }

    const termino = filtros.busqueda?.trim();
    if (termino) {
      // Sin extensión unaccent: se comparan en minúsculas y sin tildes.
      const sinTildes = (expr: string) =>
        `translate(lower(${expr}), 'áéíóúüñ', 'aeiouun')`;
      const patron = `%${termino
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      query.andWhere(
        `(${sinTildes('jornada.nombre')} LIKE :patron
          OR ${sinTildes('jornada.tecnico_responsable_nombre')} LIKE :patron
          OR EXISTS (SELECT 1 FROM metas mb WHERE mb.id = jornada.meta_id AND ${sinTildes('mb.nombre')} LIKE :patron)
          OR EXISTS (SELECT 1 FROM veredas vb WHERE vb.id = jornada.vereda_id AND ${sinTildes('vb.nombre')} LIKE :patron)
          OR EXISTS (SELECT 1 FROM municipios mub WHERE mub.id = jornada.municipio_id AND ${sinTildes('mub.nombre')} LIKE :patron)
          OR EXISTS (SELECT 1 FROM jornada_beneficiarios jbb
            JOIN beneficiarios bb ON bb.id = jbb.beneficiario_id
            WHERE jbb.jornada_id = jornada.id
              AND (${sinTildes("bb.nombres || ' ' || bb.apellidos")} LIKE :patron OR bb.numero_documento LIKE :patron)))`,
        { patron },
      );
    }

    if (usuarioActual && !usuarioTieneAccesoTotal(usuarioActual)) {
      if (usuarioSoloJornadasAsignadas(usuarioActual)) {
        query.andWhere(
          '(jornada.tecnico_responsable_id = :actualId OR EXISTS (SELECT 1 FROM jornada_equipo jea WHERE jea.jornada_id = jornada.id AND jea.usuario_id = :actualId))',
          { actualId: usuarioActual.id },
        );
      } else {
        const visibles =
          (await this.alcanceTerritorialService.idsProyectosVisibles(
            usuarioActual,
          )) ?? [];
        if (!visibles.length) return false;
        query.andWhere('jornada.proyecto_id IN (:...visiblesIds)', {
          visiblesIds: visibles,
        });
      }
    }
    return true;
  }

  /** Ids de todas las jornadas que cumplen los filtros (para el ZIP de lo filtrado). */
  async idsFiltradas(
    filtros: FiltrosJornadaDto,
    usuarioActual?: Usuario,
  ): Promise<{ ids: string[]; total: number }> {
    const query = this.jornadaRepository
      .createQueryBuilder('jornada')
      .select('jornada.id', 'id')
      .orderBy('jornada.fecha', 'DESC')
      .addOrderBy('jornada.id', 'DESC');
    if (!(await this.aplicarFiltrosListado(query, filtros, usuarioActual))) {
      return { ids: [], total: 0 };
    }
    const filas = await query
      .limit(LIMITE_IDS_FILTRADAS + 1)
      .getRawMany<{ id: string }>();
    return {
      ids: filas.slice(0, LIMITE_IDS_FILTRADAS).map((f) => f.id),
      total: filas.length,
    };
  }

  /**
   * Conteos por situación con los mismos filtros (sin el de situación), más los
   * datos que sirven para planear: planificadas vencidas, próxima jornada,
   * última aprobada y agentes con jornadas.
   */
  async resumenFiltrado(
    filtros: FiltrosJornadaDto,
    usuarioActual?: Usuario,
  ): Promise<ResumenJornadas> {
    const porSituacion = Object.fromEntries(
      Object.values(SituacionJornada).map((s) => [s, 0]),
    ) as Record<SituacionJornada, number>;
    const vacio: ResumenJornadas = {
      total: 0,
      porSituacion,
      planificadasVencidas: 0,
      agentes: 0,
      proxima: null,
      ultimaAprobada: null,
    };

    const base = async () => {
      const qb = this.jornadaRepository.createQueryBuilder('jornada');
      const ok = await this.aplicarFiltrosListado(qb, filtros, usuarioActual, {
        ignorarSituaciones: true,
      });
      return ok ? qb : null;
    };
    const situacion = sqlSituacionJornada('jornada');
    const hoy = new Date().toISOString().slice(0, 10);

    const [qConteos, qProxima, qUltima, qAgentes] = await Promise.all([
      base(),
      base(),
      base(),
      base(),
    ]);
    if (!qConteos || !qProxima || !qUltima || !qAgentes) return vacio;

    const [conteos, proxima, ultima, filaAgentes] = await Promise.all([
      qConteos
        .select(situacion, 'situacion')
        .addSelect('COUNT(*)', 'cantidad')
        .addSelect(
          `COUNT(*) FILTER (WHERE ${situacion} = '${SituacionJornada.PLANIFICADA}' AND jornada.fecha < :hoy)`,
          'vencidas',
        )
        .setParameter('hoy', hoy)
        .groupBy('situacion')
        .getRawMany<{
          situacion: SituacionJornada;
          cantidad: string;
          vencidas: string;
        }>(),
      qProxima
        .select(['jornada.id', 'jornada.fecha', 'jornada.nombre'])
        .andWhere(`${situacion} = '${SituacionJornada.PLANIFICADA}'`)
        .andWhere('jornada.fecha >= :hoyProxima', { hoyProxima: hoy })
        .orderBy('jornada.fecha', 'ASC')
        .getOne(),
      qUltima
        .select(['jornada.id', 'jornada.fecha', 'jornada.nombre'])
        .andWhere(`${situacion} = '${SituacionJornada.APROBADA}'`)
        .orderBy('jornada.fecha', 'DESC')
        .getOne(),
      // Aparte: un agente puede tener jornadas en varias situaciones.
      qAgentes
        .select('COUNT(DISTINCT jornada.tecnico_responsable_id)', 'agentes')
        .andWhere(`${situacion} != '${SituacionJornada.CANCELADA}'`)
        .getRawOne<{ agentes: string }>(),
    ]);

    let total = 0;
    let planificadasVencidas = 0;
    for (const fila of conteos) {
      const n = Number(fila.cantidad);
      porSituacion[fila.situacion] = n;
      if (fila.situacion !== SituacionJornada.CANCELADA) total += n;
      planificadasVencidas += Number(fila.vencidas);
    }

    const agentes = Number(filaAgentes?.agentes ?? 0);

    const resumida = (j: Jornada | null) =>
      j
        ? {
            id: j.id,
            fecha: String(j.fecha).slice(0, 10),
            nombre: j.nombre,
          }
        : null;

    return {
      total,
      porSituacion,
      planificadasVencidas,
      agentes,
      proxima: resumida(proxima),
      ultimaAprobada: resumida(ultima),
    };
  }

  async listarAsignadasAUsuario(
    usuario: Usuario,
    filtros?: {
      estado?: EstadoJornada;
      proyectoId?: string;
      pagina?: number;
      limite?: number;
    },
  ): Promise<RespuestaPaginadaJornadasDto> {
    const pagina = filtros?.pagina ?? 1;
    const limite = filtros?.limite ?? 50;
    const skip = (pagina - 1) * limite;

    const query = this.jornadaRepository
      .createQueryBuilder('jornada')
      .leftJoinAndSelect('jornada.proyecto', 'proyecto')
      .leftJoinAndSelect('jornada.vereda', 'vereda')
      .leftJoinAndSelect('jornada.municipio', 'municipio')
      .leftJoinAndSelect('jornada.geocerca', 'geocerca')
      .leftJoinAndSelect('jornada.meta', 'meta')
      .leftJoinAndSelect('meta.proceso', 'proceso')
      .leftJoinAndSelect('proceso.subactividad', 'subactividad')
      .leftJoinAndSelect('subactividad.actividad', 'actividad')
      .leftJoinAndSelect('jornada.plantillaFormulario', 'plantillaFormulario')
      .leftJoinAndSelect('jornada.beneficiarios', 'beneficiarios')
      .leftJoinAndSelect('jornada.asociaciones', 'asociaciones')
      .where(
        '(jornada.tecnico_responsable_id = :usuarioId OR EXISTS (SELECT 1 FROM jornada_equipo je WHERE je.jornada_id = jornada.id AND je.usuario_id = :usuarioId))',
        { usuarioId: usuario.id },
      )
      .andWhere('jornada.estado != :cancelada', {
        cancelada: EstadoJornada.CANCELADA,
      })
      .orderBy('jornada.fecha', 'ASC');

    if (filtros?.estado) {
      query.andWhere('jornada.estado = :estado', { estado: filtros.estado });
    }

    if (filtros?.proyectoId) {
      query.andWhere('jornada.proyecto_id = :proyectoId', {
        proyectoId: filtros.proyectoId,
      });
    }

    const [jornadas, total] = await query
      .skip(skip)
      .take(limite)
      .getManyAndCount();
    await this.adjuntarParticipantes(jornadas);
    const hermanosPorGrupo = await this.mapearHermanosGrupo(jornadas);
    const datos = jornadas.map((j) =>
      aRespuestaJornada(j, {
        grupo: j.grupoJornadaId
          ? hermanosPorGrupo.get(j.grupoJornadaId)
          : undefined,
      }),
    );
    return aRespuestaPaginadaJornadas(datos, total, pagina, limite);
  }

  async obtenerUna(
    id: string,
    usuarioActual?: Usuario,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: {
        proyecto: true,
        meta: {
          proceso: { subactividad: { actividad: true } },
        },
        jornadaActividades: { actividad: true, subactividad: true },
        vereda: true,
        municipio: true,
        geocerca: true,
        tecnicoResponsable: true,
        beneficiarios: true,
        asociaciones: true,
        equipo: true,
        asistentes: true,
        plantillaFormulario: true,
      },
      order: {
        jornadaActividades: { orden: 'ASC' },
        asistentes: { orden: 'ASC' },
      },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    if (usuarioActual) {
      await this.assertPuedeVerJornada(jornada, usuarioActual);
    }

    const envios = await this.envioRepository.find({
      where: { jornada: { id } },
      relations: { plantillaFormulario: true },
    });

    const evidencias = await this.evidenciaRepository.find({
      where: { jornada: { id } },
    });

    let metaEjecutadoTotal: number | undefined;
    if (jornada.meta?.id) {
      metaEjecutadoTotal = await sumarEjecutadoPorMeta(
        this.jornadaRepository,
        jornada.meta.id,
      );
    }

    const hermanosPorGrupo = await this.mapearHermanosGrupo([jornada]);

    return aRespuestaJornada(jornada, {
      enviosFormulario: envios,
      evidencias: evidencias.map((evidencia) => ({
        id: evidencia.id,
        tipo: evidencia.tipo,
        nombreArchivo: evidencia.nombreArchivo,
        urlArchivo: evidencia.urlArchivo ?? null,
        urlMiniatura: evidencia.urlMiniatura ?? null,
        tipoMime: evidencia.tipoMime,
        capturadoEn: evidencia.capturadoEn,
        estado: evidencia.estado,
      })),
      metaEjecutadoTotal,
      grupo: jornada.grupoJornadaId
        ? hermanosPorGrupo.get(jornada.grupoJornadaId)
        : undefined,
    });
  }

  async actualizar(
    id: string,
    dto: ActualizarJornadaDto,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: {
        proyecto: true,
        plantillaFormulario: true,
        beneficiarios: true,
        asociaciones: true,
      },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    if (!estadoEditable(jornada.estadoFuncional)) {
      throw new BadRequestException(
        `La jornada está en ${jornada.estadoFuncional} y no se puede modificar. Espera la revisión o una solicitud de corrección.`,
      );
    }

    const objetivos = jornada.grupoJornadaId
      ? await this.jornadaRepository.find({
          where: { grupoJornadaId: jornada.grupoJornadaId },
          relations: {
            proyecto: true,
            plantillaFormulario: true,
            beneficiarios: true,
            asociaciones: true,
          },
        })
      : [jornada];

    if (
      esLineaBase(jornada) &&
      (dto.metaId !== undefined ||
        dto.actividades !== undefined ||
        dto.plantillaFormularioId !== undefined)
    ) {
      throw new BadRequestException(
        'Una jornada de línea base no tiene meta, actividades ni otro formulario: solo se cambian fecha, técnico u observaciones.',
      );
    }

    let metaValidada: Meta | null | undefined;
    if (dto.metaId !== undefined) {
      const meta = await this.metaRepository.findOne({
        where: { id: dto.metaId },
        relations: {
          proceso: { subactividad: { actividad: { proyecto: true } } },
        },
      });

      if (!meta) {
        throw new NotFoundException(`Meta ${dto.metaId} no encontrada`);
      }

      if (
        meta.proceso.subactividad.actividad.proyecto.id !== jornada.proyecto.id
      ) {
        throw new BadRequestException(
          'La meta no pertenece al proyecto de la jornada',
        );
      }

      metaValidada = meta;
    }

    const plantillaNueva =
      dto.plantillaFormularioId !== undefined
        ? await this.resolverPlantillaOpcional(dto.plantillaFormularioId)
        : undefined;

    const lugar =
      dto.veredaId !== undefined ||
      dto.geocercaId !== undefined ||
      dto.municipioId !== undefined
        ? await this.resolverLugarJornada(
            jornada.proyecto.id,
            dto.veredaId,
            dto.geocercaId,
            dto.municipioId,
          )
        : null;

    // Fecha: en la edición normal solo se reprograma lo que aún no tiene
    // trabajo de campo. Mover una jornada ya capturada a otro periodo es un
    // caso excepcional del administrador (cambiarFecha), una por una. Las
    // jornadas del grupo cuya fecha ya movió un administrador no se tocan.
    const nuevaFecha = dto.fecha?.slice(0, 10);
    const cambianFecha = nuevaFecha
      ? objetivos.filter(
          (o) => !o.fechaCambiadaEn && this.aDiaIso(o.fecha) !== nuevaFecha,
        )
      : [];
    if (cambianFecha.length) {
      const conEnvios = await this.envioRepository.count({
        where: { jornada: { id: In(cambianFecha.map((o) => o.id)) } },
      });
      const capturadas = cambianFecha.some(
        (o) => o.estado !== EstadoJornada.PLANIFICADA,
      );
      if (conEnvios || capturadas) {
        throw new BadRequestException(
          cambianFecha.length > 1
            ? 'Alguna jornada del grupo ya tiene trabajo de campo registrado y su fecha no se puede reprogramar desde aquí. Un administrador puede moverlas una por una con "Cambiar fecha".'
            : 'Esta jornada ya tiene trabajo de campo registrado y su fecha no se puede reprogramar desde aquí. Un administrador puede moverla con "Cambiar fecha".',
        );
      }
    }
    const idsCambianFecha = new Set(cambianFecha.map((o) => o.id));

    for (const objetivo of objetivos) {
      if (dto.fecha !== undefined && idsCambianFecha.has(objetivo.id)) {
        this.validarFechaDentroDelProyecto(dto.fecha, objetivo.proyecto);
        objetivo.fecha = new Date(dto.fecha);
      }
      if (dto.nombre !== undefined) {
        objetivo.nombre = dto.nombre.trim() ? dto.nombre.trim() : null;
      }
      if (dto.observaciones !== undefined) {
        objetivo.observaciones = dto.observaciones;
      }
      if (dto.latitud !== undefined) objetivo.latitud = dto.latitud;
      if (dto.longitud !== undefined) objetivo.longitud = dto.longitud;
      if (dto.tipo !== undefined) objetivo.tipo = dto.tipo;
      if (lugar) {
        objetivo.vereda = lugar.vereda;
        objetivo.municipio = lugar.municipio;
        objetivo.geocerca = lugar.geocerca;
      }
      if (plantillaNueva !== undefined) {
        objetivo.plantillaFormulario = plantillaNueva;
        if (plantillaNueva) {
          objetivo.tipo =
            plantillaNueva.tipoPlantilla === TipoPlantilla.GRUPAL
              ? TipoJornada.GRUPAL
              : TipoJornada.INDIVIDUAL;
        }
      }
      if (metaValidada !== undefined) {
        objetivo.meta = { id: dto.metaId! } as Meta;
      }

      // cantidadEjecutada es por agente: solo en la jornada solicitada
      if (dto.cantidadEjecutada !== undefined && objetivo.id === id) {
        objetivo.cantidadEjecutada = dto.cantidadEjecutada;
      }
    }

    if (dto.beneficiarioIds !== undefined || dto.asociacionIds !== undefined) {
      const beneficiarioIds =
        dto.beneficiarioIds ?? jornada.beneficiarios?.map((b) => b.id) ?? [];
      const asociacionIds =
        dto.asociacionIds ?? jornada.asociaciones?.map((a) => a.id) ?? [];
      this.validarAsignacionExclusiva(beneficiarioIds, asociacionIds);

      const participantes = await this.resolverParticipantesDeProyecto(
        jornada.proyecto.id,
        beneficiarioIds,
        asociacionIds,
      );
      // Cada jornada del grupo atiende a su propio beneficiario: la
      // asignación solo se cambia en la jornada solicitada.
      const objetivo = objetivos.find((o) => o.id === id)!;
      if (dto.beneficiarioIds !== undefined) {
        objetivo.beneficiarios = participantes.beneficiarios;
      }
      if (dto.asociacionIds !== undefined) {
        objetivo.asociaciones = participantes.asociaciones;
      }
    }

    if (dto.actividades !== undefined) {
      for (const objetivo of objetivos) {
        await this.jornadaActividadRepository.delete({
          jornada: { id: objetivo.id },
        });
        const lineas = await this.validarActividadesJornada(
          objetivo.proyecto.id,
          dto.actividades,
        );
        objetivo.jornadaActividades = lineas.map((linea) =>
          this.jornadaActividadRepository.create({
            ...linea,
            jornada: { id: objetivo.id },
          }),
        );
      }
    }

    await this.jornadaRepository.save(objetivos);
    return this.obtenerUna(id);
  }

  /**
   * Cambio excepcional de fecha (solo administrador): se usa para reportar en
   * otro periodo una jornada ya capturada, p. ej. adelantada en noviembre y
   * reportada en diciembre. Cambia solo esta jornada, no su grupo. Métricas,
   * filtros y reportes leen la fecha nueva; la original queda guardada y el
   * cambio se registra en Seguimiento.
   */
  async cambiarFecha(
    id: string,
    dto: CambiarFechaJornadaDto,
    usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: { proyecto: true },
    });
    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }
    if (jornada.estado === EstadoJornada.CANCELADA) {
      throw new BadRequestException(
        'La jornada está cancelada; no se le cambia la fecha.',
      );
    }

    const anterior = this.aDiaIso(jornada.fecha);
    const nueva = dto.fecha.slice(0, 10);
    if (anterior === nueva) {
      throw new BadRequestException('La jornada ya tiene esa fecha.');
    }
    this.validarFechaDentroDelProyecto(nueva, jornada.proyecto);
    const motivo = dto.motivo.trim();

    // Se conserva la primera fecha: si se mueve varias veces, la original
    // sigue siendo la que tenía antes de cualquier cambio.
    if (!jornada.fechaOriginal) jornada.fechaOriginal = jornada.fecha;
    jornada.fecha = new Date(nueva);
    jornada.fechaCambiadaEn = new Date();
    jornada.fechaCambiadaPorId = usuario.id;
    jornada.fechaCambiadaPorNombre = usuario.nombreCompleto ?? null;
    jornada.motivoCambioFecha = motivo;
    await this.jornadaRepository.save(jornada);

    await this.cronologiaService.registrar({
      actorId: usuario.id,
      proyectoId: jornada.proyecto.id,
      accion: 'JORNADA_FECHA_CAMBIADA',
      entidadTipo: 'jornada',
      entidadId: jornada.id,
      contextoTitulo: {
        fechaAnterior: this.formatoFechaTitulo(anterior),
        fechaNueva: this.formatoFechaTitulo(nueva),
      },
      detalle: detalleConOrigen('api', {
        fechaAnterior: anterior,
        fechaNueva: nueva,
        fechaOriginal: this.aDiaIso(jornada.fechaOriginal),
        motivo,
      }),
    });

    return this.obtenerUna(id);
  }

  async cancelar(
    id: string,
    usuarioActual: Usuario,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: { proyecto: true },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    const objetivos = jornada.grupoJornadaId
      ? await this.jornadaRepository.find({
          where: { grupoJornadaId: jornada.grupoJornadaId },
          relations: { proyecto: true },
        })
      : [jornada];

    for (const objetivo of objetivos) {
      if (objetivo.estado === EstadoJornada.CANCELADA) continue;

      objetivo.estado = EstadoJornada.CANCELADA;
      await this.jornadaRepository.save(objetivo);

      const fechaStr =
        objetivo.fecha instanceof Date
          ? objetivo.fecha.toISOString().slice(0, 10)
          : String(objetivo.fecha).slice(0, 10);

      await this.cronologiaService.registrar({
        actorId: usuarioActual.id,
        proyectoId: objetivo.proyecto.id,
        accion: 'JORNADA_CANCELADA',
        entidadTipo: 'jornada',
        entidadId: objetivo.id,
        contextoTitulo: {
          nombreJornadaFecha: this.formatoFechaTitulo(fechaStr),
        },
        detalle: detalleConOrigen('api'),
      });
    }

    return this.obtenerUna(id);
  }

  async eliminar(id: string, forzar = false): Promise<void> {
    const jornada = await this.jornadaRepository.findOne({ where: { id } });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    const objetivos = jornada.grupoJornadaId
      ? await this.jornadaRepository.find({
          where: { grupoJornadaId: jornada.grupoJornadaId },
        })
      : [jornada];

    const ids = objetivos.map((o) => o.id);

    if (!forzar) {
      for (const objetivo of objetivos) {
        const [envios, evidencias, documentos, documentosExternos, registros] =
          await Promise.all([
            this.envioRepository.count({
              where: { jornada: { id: objetivo.id } },
            }),
            this.evidenciaRepository.count({
              where: { jornada: { id: objetivo.id } },
            }),
            this.dataSource.query<{ count: string }[]>(
              `SELECT COUNT(*)::text AS count FROM documents WHERE jornada_id = $1`,
              [objetivo.id],
            ),
            this.dataSource.query<{ count: string }[]>(
              `SELECT COUNT(*)::text AS count FROM documentos_externos WHERE jornada_id = $1`,
              [objetivo.id],
            ),
            this.dataSource.query<{ count: string }[]>(
              `SELECT COUNT(*)::text AS count FROM registros_indicador WHERE jornada_id = $1`,
              [objetivo.id],
            ),
          ]);

        const totalDocumentos = Number(documentos[0]?.count ?? 0);
        const totalDocumentosExternos = Number(
          documentosExternos[0]?.count ?? 0,
        );
        const totalRegistros = Number(registros[0]?.count ?? 0);

        if (
          envios > 0 ||
          evidencias > 0 ||
          totalDocumentos > 0 ||
          totalDocumentosExternos > 0 ||
          totalRegistros > 0
        ) {
          throw new BadRequestException(
            'No se puede eliminar una jornada con formularios, evidencias, documentos o registros de indicadores. Confirma el borrado forzado para continuar.',
          );
        }
      }
    }

    await this.dataSource.transaction(async (manager) => {
      if (forzar) {
        await manager.query(
          `DELETE FROM respuestas_formulario WHERE envio_formulario_id IN (
             SELECT id FROM envios_formulario WHERE jornada_id = ANY($1::uuid[])
           )`,
          [ids],
        );
        await manager.query(
          `DELETE FROM envios_formulario WHERE jornada_id = ANY($1::uuid[])`,
          [ids],
        );
        await manager.query(
          `DELETE FROM evidencias WHERE jornada_id = ANY($1::uuid[])`,
          [ids],
        );
      }

      await manager.query(
        `DELETE FROM jornada_asistentes WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM jornada_equipo WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM jornada_beneficiarios WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM jornada_actividades WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );

      // Flujo de revisión / subida al proyecto
      await manager.query(
        `DELETE FROM approvals WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `UPDATE rejections SET resolution_version_id = NULL
         WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM rejections WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM audit_logs WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `UPDATE documents SET version_vigente_id = NULL
         WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM document_versions WHERE document_id IN (
           SELECT id FROM documents WHERE jornada_id = ANY($1::uuid[])
         )`,
        [ids],
      );
      await manager.query(
        `DELETE FROM documents WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM documentos_externos WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );
      await manager.query(
        `DELETE FROM registros_indicador WHERE jornada_id = ANY($1::uuid[])`,
        [ids],
      );

      await manager.query(
        `DELETE FROM eventos_cronologia
         WHERE entidad_tipo = 'jornada' AND entidad_id = ANY($1::uuid[])`,
        [ids],
      );

      await manager.query(`DELETE FROM jornadas WHERE id = ANY($1::uuid[])`, [
        ids,
      ]);
    });
  }

  async cambiarEstado(
    id: string,
    dto: CambiarEstadoJornadaDto,
    usuarioActual: Usuario,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: { equipo: true, tecnicoResponsable: true, proyecto: true },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    await this.verificarPermisoEstado(jornada, usuarioActual);

    const transiciones = TRANSICIONES_VALIDAS[jornada.estado] ?? [];

    if (!transiciones.includes(dto.estado)) {
      throw new BadRequestException(
        `No se puede cambiar de ${jornada.estado} a ${dto.estado}`,
      );
    }

    const estadoAnterior = jornada.estado;
    jornada.estado = dto.estado;
    await this.jornadaRepository.save(jornada);

    const jornadaConProyecto = await this.jornadaRepository.findOne({
      where: { id },
      relations: { proyecto: true },
    });

    if (jornadaConProyecto?.proyecto?.id) {
      const accion =
        dto.estado === EstadoJornada.CANCELADA
          ? 'JORNADA_CANCELADA'
          : 'JORNADA_ESTADO_CAMBIADO';

      const fechaStr =
        jornadaConProyecto.fecha instanceof Date
          ? jornadaConProyecto.fecha.toISOString().slice(0, 10)
          : String(jornadaConProyecto.fecha).slice(0, 10);

      await this.cronologiaService.registrar({
        actorId: usuarioActual.id,
        proyectoId: jornadaConProyecto.proyecto.id,
        accion,
        entidadTipo: 'jornada',
        entidadId: id,
        contextoTitulo: {
          estadoAnterior,
          estadoNuevo: dto.estado,
          nombreJornadaFecha: this.formatoFechaTitulo(fechaStr),
        },
        detalle: detalleConOrigen('api', {
          estadoAnterior,
          estadoNuevo: dto.estado,
        }),
      });
    }

    return this.obtenerUna(id);
  }

  async agregarBeneficiarios(
    jornadaId: string,
    dto: AgregarBeneficiariosDto,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id: jornadaId },
      relations: { beneficiarios: true, proyecto: true },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${jornadaId} no encontrada`);
    }

    const participantes = await this.resolverParticipantesDeProyecto(
      jornada.proyecto.id,
      dto.beneficiarioIds,
      [],
    );

    const existentes = new Set(jornada.beneficiarios?.map((b) => b.id) ?? []);
    const nuevos = participantes.beneficiarios.filter(
      (b) => !existentes.has(b.id),
    );
    jornada.beneficiarios = [...(jornada.beneficiarios ?? []), ...nuevos];

    await this.jornadaRepository.save(jornada);
    return this.obtenerUna(jornadaId);
  }

  async agregarMiembroEquipo(
    jornadaId: string,
    dto: AgregarMiembroEquipoDto,
  ): Promise<RespuestaJornadaDto> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id: jornadaId },
      relations: { equipo: true },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${jornadaId} no encontrada`);
    }

    const usuario = await this.usuarioRepository.findOne({
      where: { id: dto.usuarioId },
    });

    if (!usuario) {
      throw new NotFoundException(`Usuario ${dto.usuarioId} no encontrado`);
    }

    const yaEnEquipo = jornada.equipo?.some((u) => u.id === dto.usuarioId);

    if (!yaEnEquipo) {
      jornada.equipo = [...(jornada.equipo ?? []), usuario];
      await this.jornadaRepository.save(jornada);
    }

    return this.obtenerUna(jornadaId);
  }

  async obtenerResumen(jornadaId: string): Promise<ResumenJornadaDto> {
    await this.buscarJornada(jornadaId);

    const conteoFormularios = await this.envioRepository.countBy({
      jornada: { id: jornadaId },
    });

    const conteoEvidencias = await this.evidenciaRepository.countBy({
      jornada: { id: jornadaId },
    });

    const conteoFirmas = await this.evidenciaRepository.countBy({
      jornada: { id: jornadaId },
      tipo: TipoEvidencia.FIRMA,
    });

    const resultado = await this.jornadaRepository
      .createQueryBuilder('jornada')
      .innerJoin('jornada.beneficiarios', 'beneficiario')
      .where('jornada.id = :jornadaId', { jornadaId })
      .select('COUNT(DISTINCT beneficiario.id)', 'conteo')
      .getRawOne<{ conteo: string }>();

    return aResumenJornada({
      conteoFormularios,
      conteoEvidencias,
      conteoFirmas,
      beneficiariosAtendidos: Number(resultado?.conteo ?? 0),
    });
  }

  async listarAsistencia(
    jornadaId: string,
  ): Promise<RespuestaAsistenteJornadaDto[]> {
    await this.asegurarJornadaGrupal(jornadaId);
    const asistentes = await this.asistenteRepository.find({
      where: { jornada: { id: jornadaId } },
      order: { orden: 'ASC' },
    });
    return asistentes.map((a) => this.mapearAsistente(a));
  }

  async guardarAsistencia(
    jornadaId: string,
    dto: GuardarAsistenciaJornadaDto,
  ): Promise<RespuestaAsistenteJornadaDto[]> {
    await this.asegurarJornadaGrupal(jornadaId);

    for (const item of dto.asistentes) {
      this.validarFirmaDataUrl(item.firmaDataUrl);
    }

    await this.asistenteRepository.delete({ jornada: { id: jornadaId } });

    const creados = dto.asistentes.map((item, index) =>
      this.asistenteRepository.create({
        jornada: { id: jornadaId } as Jornada,
        nombreCompleto: item.nombreCompleto.trim(),
        documento: item.documento?.trim() || null,
        firmaDataUrl: item.firmaDataUrl?.trim() || null,
        firmadoEn: item.firmaDataUrl?.trim() ? new Date() : null,
        orden: index,
      }),
    );

    const guardados = await this.asistenteRepository.save(creados);
    return guardados
      .sort((a, b) => a.orden - b.orden)
      .map((a) => this.mapearAsistente(a));
  }

  async agregarAsistente(
    jornadaId: string,
    dto: CrearAsistenteJornadaDto,
  ): Promise<RespuestaAsistenteJornadaDto> {
    await this.asegurarJornadaGrupal(jornadaId);

    const ultimo = await this.asistenteRepository.findOne({
      where: { jornada: { id: jornadaId } },
      order: { orden: 'DESC' },
    });

    const asistente = await this.asistenteRepository.save(
      this.asistenteRepository.create({
        jornada: { id: jornadaId } as Jornada,
        nombreCompleto: dto.nombreCompleto.trim(),
        documento: dto.documento?.trim() || null,
        firmaDataUrl: null,
        firmadoEn: null,
        orden: (ultimo?.orden ?? -1) + 1,
      }),
    );

    return this.mapearAsistente(asistente);
  }

  async actualizarAsistente(
    jornadaId: string,
    asistenteId: string,
    dto: ActualizarAsistenteJornadaDto,
  ): Promise<RespuestaAsistenteJornadaDto> {
    await this.asegurarJornadaGrupal(jornadaId);
    this.validarFirmaDataUrl(dto.firmaDataUrl);

    const asistente = await this.asistenteRepository.findOne({
      where: { id: asistenteId, jornada: { id: jornadaId } },
    });

    if (!asistente) {
      throw new NotFoundException(
        `Asistente ${asistenteId} no encontrado en la jornada`,
      );
    }

    if (dto.nombreCompleto !== undefined) {
      asistente.nombreCompleto = dto.nombreCompleto.trim();
    }
    if (dto.documento !== undefined) {
      asistente.documento = dto.documento?.trim() || null;
    }
    if (dto.firmaDataUrl !== undefined) {
      const firma = dto.firmaDataUrl?.trim() || null;
      asistente.firmaDataUrl = firma;
      asistente.firmadoEn = firma ? new Date() : null;
    }

    const guardado = await this.asistenteRepository.save(asistente);
    return this.mapearAsistente(guardado);
  }

  async eliminarAsistente(
    jornadaId: string,
    asistenteId: string,
  ): Promise<void> {
    await this.asegurarJornadaGrupal(jornadaId);
    const resultado = await this.asistenteRepository.delete({
      id: asistenteId,
      jornada: { id: jornadaId },
    });
    if (!resultado.affected) {
      throw new NotFoundException(
        `Asistente ${asistenteId} no encontrado en la jornada`,
      );
    }
  }

  async generarPdfAsistencia(jornadaId: string): Promise<Buffer> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id: jornadaId },
      relations: {
        proyecto: true,
        vereda: true,
        municipio: true,
        geocerca: true,
        meta: { proceso: true },
        tecnicoResponsable: true,
        plantillaFormulario: { campos: true },
      },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${jornadaId} no encontrada`);
    }

    if (esLineaBase(jornada)) {
      throw new BadRequestException(
        'Las jornadas de línea base no generan PDF: sus respuestas se consultan en la pestaña Línea base.',
      );
    }

    if (jornada.tipo !== TipoJornada.GRUPAL) {
      throw new BadRequestException(
        'Solo las jornadas grupales tienen lista de asistencia en PDF',
      );
    }

    const procesoId = jornada.meta?.proceso?.id;
    const plantilla = jornada.plantillaFormulario?.estaActivo
      ? jornada.plantillaFormulario
      : procesoId
        ? await this.plantillaRepository.findOne({
            where: {
              procesos: { id: procesoId },
              estaActivo: true,
              tipoPlantilla: TipoPlantilla.GRUPAL,
            },
            relations: { campos: true },
          })
        : null;

    if (!plantilla) {
      throw new BadRequestException(
        jornada.plantillaFormulario
          ? 'La plantilla de esta jornada no está publicada'
          : 'No hay formulario grupal publicado asignado al proceso',
      );
    }

    const campos = (plantilla.campos ?? [])
      .slice()
      .sort((a, b) => a.orden - b.orden);

    const camposTabla = campos.filter((c) => c.tipoCampo === TipoCampo.TABLA);
    const camposCabecera = campos.filter(
      (c) => c.tipoCampo !== TipoCampo.TABLA,
    );

    const envios = await this.envioRepository.find({
      where: {
        jornada: { id: jornadaId },
        plantillaFormulario: { id: plantilla.id },
      },
      order: { indiceFila: 'ASC' },
    });

    const basePdf = {
      proyectoNombre: jornada.proyecto?.nombre ?? 'Proyecto',
      plantillaNombre: plantilla.nombre,
      fecha: jornada.fecha,
      veredaNombre:
        jornada.geocerca?.nombre ??
        ([jornada.vereda?.nombre, jornada.municipio?.nombre]
          .filter(Boolean)
          .join(' · ') ||
          undefined),
      metaNombre: jornada.meta?.nombre,
      unidadMedida: jornada.meta?.unidadMedida ?? null,
      cantidadEjecutada:
        jornada.cantidadEjecutada != null
          ? Number(jornada.cantidadEjecutada)
          : null,
      tecnicoNombre:
        jornada.tecnicoResponsableNombre ||
        jornada.tecnicoResponsable?.nombreCompleto ||
        null,
      observaciones: jornada.observaciones,
    };

    // Modelo nuevo: cabecera + matrices en un solo envío
    if (camposTabla.length > 0) {
      const envio = envios[0];
      const respuestas = envio
        ? await this.respuestaRepository.find({
            where: { envioFormulario: { id: envio.id } },
          })
        : [];

      const cabecera = camposCabecera.map((campo) => {
        const resp = respuestas.find((r) => r.claveCampo === campo.clave);
        return {
          etiqueta: campo.etiqueta,
          valor: resp ? this.valorRespuestaTexto(resp) : null,
          esFirma: campo.tipoCampo === TipoCampo.FIRMA,
          tipoCampo: campo.tipoCampo,
        };
      });

      const tablas = camposTabla.map((campoTabla) => {
        const resp = respuestas.find((r) => r.claveCampo === campoTabla.clave);
        const columnasDef = this.columnasDeTabla(campoTabla);
        const filasBrutas =
          resp?.valorJson && Array.isArray(resp.valorJson.filas)
            ? (resp.valorJson.filas as Record<string, unknown>[])
            : [];

        const filas = filasBrutas.map((fila) => {
          const mapa: Record<string, string | null> = {};
          for (const col of columnasDef) {
            const v = fila[col.clave];
            if (v == null || v === '') {
              mapa[col.clave] = null;
            } else if (typeof v === 'boolean') {
              mapa[col.clave] = v ? 'Sí' : 'No';
            } else {
              mapa[col.clave] = String(v);
            }
          }
          return mapa;
        });

        return {
          titulo: campoTabla.etiqueta,
          columnas: columnasDef.map((c) => ({
            clave: c.clave,
            etiqueta: c.etiqueta,
            esFirma: c.tipoCampo === 'FIRMA',
          })),
          filas,
        };
      });

      return generarPdfAsistenciaJornada({
        ...basePdf,
        cabecera,
        tablas,
      });
    }

    // Legacy: cada envío = una fila; todos los campos son columnas
    const filas: Array<Record<string, string | null>> = [];
    for (const envio of envios) {
      const respuestas = await this.respuestaRepository.find({
        where: { envioFormulario: { id: envio.id } },
        relations: { campoFormulario: true },
      });
      const mapa: Record<string, string | null> = {};
      for (const campo of campos) {
        const resp = respuestas.find((r) => r.claveCampo === campo.clave);
        mapa[campo.clave] = resp ? this.valorRespuestaTexto(resp) : null;
      }
      filas.push(mapa);
    }

    return generarPdfAsistenciaJornada({
      ...basePdf,
      tablas: [
        {
          columnas: campos.map((c) => ({
            clave: c.clave,
            etiqueta: c.etiqueta,
            esFirma: c.tipoCampo === TipoCampo.FIRMA,
          })),
          filas,
        },
      ],
    });
  }

  async generarPdfFormulario(jornadaId: string): Promise<Buffer> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id: jornadaId },
      relations: {
        proyecto: true,
        vereda: true,
        municipio: true,
        geocerca: true,
        meta: { proceso: { subactividad: { actividad: true } } },
        tecnicoResponsable: true,
      },
    });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${jornadaId} no encontrada`);
    }

    if (esLineaBase(jornada)) {
      throw new BadRequestException(
        'Las jornadas de línea base no generan PDF: sus respuestas se consultan en la pestaña Línea base.',
      );
    }

    if (jornada.tipo === TipoJornada.GRUPAL) {
      throw new BadRequestException(
        'Para jornadas grupales usa el PDF de lista de asistencia',
      );
    }

    const envios = await this.envioRepository.find({
      where: { jornada: { id: jornadaId } },
      relations: { plantillaFormulario: { campos: true }, beneficiario: true },
      order: { enviadoEn: 'ASC', indiceFila: 'ASC' },
    });

    const basePdf = {
      proyectoNombre: jornada.proyecto?.nombre ?? 'Proyecto',
      tituloDocumento: 'REPORTE DE FORMULARIO',
      fecha: jornada.fecha,
      veredaNombre:
        jornada.geocerca?.nombre ??
        ([jornada.vereda?.nombre, jornada.municipio?.nombre]
          .filter(Boolean)
          .join(' · ') ||
          undefined),
      metaNombre: jornada.meta?.nombre,
      unidadMedida: jornada.meta?.unidadMedida ?? null,
      cantidadEjecutada:
        jornada.cantidadEjecutada != null
          ? Number(jornada.cantidadEjecutada)
          : null,
      tecnicoNombre:
        jornada.tecnicoResponsableNombre ||
        jornada.tecnicoResponsable?.nombreCompleto ||
        null,
      observaciones: jornada.observaciones,
    };

    if (envios.length === 0) {
      return generarPdfAsistenciaJornada({
        ...basePdf,
        plantillaNombre: 'Formulario de campo',
        resumenPie: 'sin respuestas',
        cabecera: [
          {
            etiqueta: 'Estado del formulario',
            valor: 'Sin respuestas registradas aún',
          },
        ],
        tablas: [],
      });
    }

    return this.armarReporteJornada(jornada, envios);
  }

  /**
   * PDF "Reporte de jornada" (diseño A + C). Clasifica cada respuesta por su
   * tipo y deja al generador la presentación; nunca depende de preguntas
   * concretas del formulario.
   */
  private async armarReporteJornada(
    jornada: Jornada,
    envios: EnvioFormulario[],
  ): Promise<Buffer> {
    const meta = jornada.meta;
    const subactividad = meta?.proceso?.subactividad;
    const beneficiarioJornada = envios.find(
      (e) => e.beneficiario,
    )?.beneficiario;
    const nombreBeneficiario = beneficiarioJornada
      ? `${beneficiarioJornada.nombres} ${beneficiarioJornada.apellidos}`.trim()
      : null;
    const agente =
      jornada.tecnicoResponsableNombre ||
      jornada.tecnicoResponsable?.nombreCompleto ||
      null;

    let fechaVisita: string | null = null;
    const enviosReporte: EnvioReporte[] = [];

    for (const envio of envios) {
      const plantilla = envio.plantillaFormulario;
      if (!plantilla) continue;
      const respuestas = await this.respuestaRepository.find({
        where: { envioFormulario: { id: envio.id } },
      });
      const persona = envio.beneficiario
        ? `${envio.beneficiario.nombres} ${envio.beneficiario.apellidos}`.trim()
        : null;
      const campos: CampoReporte[] = [];

      const ordenados = (plantilla.campos ?? [])
        .slice()
        .sort((a, b) => a.orden - b.orden);
      for (const campo of ordenados) {
        const resp = respuestas.find((r) => r.claveCampo === campo.clave);
        const etiqueta = etiquetaTipoOracion(campo.etiqueta);
        const opciones = campo.opciones ?? {};
        const seccion =
          typeof opciones.seccion === 'string' ? opciones.seccion : null;

        if (campo.tipoCampo === TipoCampo.TABLA) {
          const columnas = this.columnasDeTabla(campo);
          const brutas =
            resp?.valorJson && Array.isArray(resp.valorJson.filas)
              ? (resp.valorJson.filas as Record<string, unknown>[])
              : [];
          campos.push({
            etiqueta,
            tipo: 'TABLA',
            valor: null,
            seccion,
            tabla: {
              columnas: columnas.map((c) => ({
                clave: c.clave,
                etiqueta: etiquetaTipoOracion(c.etiqueta),
              })),
              filas: brutas.map((fila) => {
                const mapa: Record<string, string | null> = {};
                for (const col of columnas) {
                  const v = fila[col.clave];
                  mapa[col.clave] =
                    v == null || v === ''
                      ? null
                      : typeof v === 'boolean'
                        ? v
                          ? 'Sí'
                          : 'No'
                        : String(v);
                }
                return mapa;
              }),
            },
          });
          continue;
        }

        if (
          campo.tipoCampo === TipoCampo.FOTO ||
          campo.tipoCampo === TipoCampo.FIRMA
        ) {
          const esFirma = campo.tipoCampo === TipoCampo.FIRMA;
          const crudo = resp?.urlArchivo ?? resp?.valorTexto ?? null;
          const imagen = crudo
            ? await this.imagenParaPdf(crudo, esFirma ? 'png' : 'jpeg')
            : null;
          campos.push({
            etiqueta,
            tipo: esFirma ? 'FIRMA' : 'FOTO',
            valor: crudo ? 'imagen' : null,
            imagen,
            seccion,
            firmante: esFirma
              ? this.firmanteDeEtiqueta(campo.etiqueta, {
                  beneficiario: persona ?? nombreBeneficiario,
                  documento: (envio.beneficiario ?? beneficiarioJornada)
                    ?.numeroDocumento,
                  agente,
                })
              : null,
          });
          continue;
        }

        const valor = resp ? this.valorParaReporte(campo, resp) : null;
        if (
          campo.tipoCampo === TipoCampo.FECHA &&
          valor &&
          !fechaVisita &&
          /visita/i.test(campo.etiqueta)
        ) {
          fechaVisita = valor;
        }
        campos.push({
          etiqueta,
          // Texto largo a ancho completo (sección 8 del diseño).
          tipo:
            campo.tipoCampo === TipoCampo.TEXTO && (valor?.length ?? 0) > 120
              ? 'TEXTO_LARGO'
              : 'CAMPO',
          valor,
          seccion,
        });
      }

      enviosReporte.push({
        titulo:
          envios.length > 1
            ? persona ||
              (envio.indiceFila > 0
                ? `${plantilla.nombre} · fila ${envio.indiceFila + 1}`
                : plantilla.nombre)
            : null,
        campos,
      });
    }

    const plantillaNombre =
      envios[0]?.plantillaFormulario?.nombre ?? 'Formulario de campo';
    const lugar =
      jornada.geocerca?.nombre ??
      ([jornada.vereda?.nombre, jornada.municipio?.nombre]
        .filter(Boolean)
        .join(' · ') ||
        null);
    const unidades =
      jornada.cantidadEjecutada != null
        ? `${numeroConMiles(String(Number(jornada.cantidadEjecutada)))} ${
            meta?.unidadMedida ?? ''
          }`.trim()
        : null;

    return generarPdfReporteJornada({
      titulo: 'REPORTE DE JORNADA',
      subtitulo: `${plantillaNombre} · Anexo al informe mensual`,
      proyecto: jornada.proyecto?.nombre ?? 'Proyecto',
      actividad: subactividad?.actividad?.nombre ?? null,
      subactividadMeta:
        [subactividad?.nombre, meta?.nombre].filter(Boolean).join(' / ') ||
        null,
      codigo: jornada.id.slice(0, 8).toUpperCase(),
      fechaJornada: fechaDdMmAaaa(this.aDiaIso(jornada.fecha)),
      agente,
      fechaVisita,
      beneficiario: nombreBeneficiario,
      veredaUnidades: [lugar, unidades].filter(Boolean).join(' / ') || null,
      observacionesJornada: jornada.observaciones,
      envios: enviosReporte,
      acento: process.env.REPORTE_JORNADA_ACENTO || undefined,
      generadoEn: new Date(),
    });
  }

  /** Valor legible de una respuesta según el formato del diseño. */
  private valorParaReporte(
    campo: CampoFormulario,
    resp: RespuestaFormulario,
  ): string | null {
    if (campo.tipoCampo === TipoCampo.VEREDA_PDET) {
      const nombre = (resp.valorJson as { nombre?: unknown } | null)?.nombre;
      if (typeof nombre === 'string') return nombre;
    }
    const valor = this.valorRespuestaTexto(resp);
    if (valor == null || !valor.trim() || valor.trim() === '—') return null;
    if (campo.tipoCampo === TipoCampo.FECHA) return fechaDdMmAaaa(valor);
    if (campo.tipoCampo === TipoCampo.NUMERO) return numeroConMiles(valor);
    return valor.trim();
  }

  /**
   * Nombre de quien firma, solo si se puede asociar con certeza por la
   * etiqueta. Si no, el PDF muestra solo el rol (no se inventan nombres).
   */
  private firmanteDeEtiqueta(
    etiqueta: string,
    personas: {
      beneficiario?: string | null;
      documento?: string | null;
      agente?: string | null;
    },
  ): string | null {
    const texto = etiqueta.toLowerCase();
    if (/benefici|atiende|productor|usuario/.test(texto)) {
      if (!personas.beneficiario) return null;
      return personas.documento
        ? `${personas.beneficiario} · C.C. ${personas.documento}`
        : personas.beneficiario;
    }
    if (/t[eé]cnico|responsable|agente|profesional|extensionista/.test(texto)) {
      return personas.agente ?? null;
    }
    return null;
  }

  /**
   * Imagen de una respuesta (data URL o archivo en disco) lista para PDFKit:
   * se convierte a JPEG (fotos) o PNG (firmas, conserva transparencia) y se
   * reduce para que el PDF no pese de más.
   */
  private async imagenParaPdf(
    valor: string,
    formato: 'jpeg' | 'png',
  ): Promise<Buffer | null> {
    let original: Buffer | null = null;
    const data = leerDataUrl(valor);
    if (data) {
      if (!data.mime.startsWith('image/')) return null;
      original = Buffer.from(data.base64, 'base64');
    } else if (!/^https?:\/\//i.test(valor)) {
      const base = process.env.RUTA_SUBIDAS || join(process.cwd(), 'subidas');
      const candidatos = [
        valor,
        join(process.cwd(), valor),
        join(base, valor.replace(/^subidas[/\\]/, '')),
      ];
      const ruta = candidatos.find((c) => existsSync(c));
      if (ruta) original = await readFile(ruta);
    }
    if (!original) return null;
    try {
      const sharp = (await import('sharp')).default;
      const img = sharp(original)
        .rotate()
        .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true });
      return formato === 'png'
        ? await img.png().toBuffer()
        : await img.jpeg({ quality: 80 }).toBuffer();
    } catch {
      return null;
    }
  }

  private columnasDeTabla(campo: CampoFormulario): Array<{
    clave: string;
    etiqueta: string;
    tipoCampo: string;
  }> {
    const opciones = campo.opciones as
      | { columnas?: Array<Record<string, unknown>> }
      | null
      | undefined;
    const columnas = opciones?.columnas;
    if (!Array.isArray(columnas)) return [];

    return columnas
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({
        clave: String(c.clave ?? ''),
        etiqueta: String(c.etiqueta ?? c.clave ?? ''),
        tipoCampo: String(c.tipoCampo ?? 'TEXTO'),
      }))
      .filter((c) => c.clave);
  }

  private valorRespuestaTexto(resp: RespuestaFormulario): string | null {
    if (resp.urlArchivo != null) return valorLegibleAdjunto(resp.urlArchivo);
    if (resp.valorBooleano != null) return resp.valorBooleano ? 'Sí' : 'No';
    if (resp.valorTexto != null) {
      const texto = resp.valorTexto.trim();
      if (texto.startsWith('[')) {
        try {
          const parsed = JSON.parse(texto) as unknown;
          if (Array.isArray(parsed)) {
            return parsed
              .map((v) => String(v))
              .filter(Boolean)
              .join(', ');
          }
        } catch {
          // texto plano
        }
      }
      return resp.valorTexto;
    }
    if (resp.valorNumero != null) return String(resp.valorNumero);
    if (resp.valorFecha != null)
      return resp.valorFecha.toISOString().slice(0, 10);
    if (resp.valorJson != null) {
      if (Array.isArray(resp.valorJson)) {
        return resp.valorJson
          .map((v) => String(v))
          .filter(Boolean)
          .join(', ');
      }
      const punto = leerPuntoGps(resp.valorJson);
      if (punto) {
        const partes: string[] = [];
        if (punto.precisionMetros !== null) {
          partes.push(`±${Math.round(punto.precisionMetros)} m`);
        }
        if (punto.calidad === 'BAJA') partes.push('precisión baja');
        const detalle = partes.length ? ` (${partes.join(', ')})` : '';
        return `${punto.latitud.toFixed(6)}, ${punto.longitud.toFixed(6)}${detalle}`;
      }
      return JSON.stringify(resp.valorJson);
    }
    return null;
  }

  private mapearAsistente(
    asistente: JornadaAsistente,
  ): RespuestaAsistenteJornadaDto {
    return {
      id: asistente.id,
      nombreCompleto: asistente.nombreCompleto,
      documento: asistente.documento,
      firmaDataUrl: asistente.firmaDataUrl,
      firmadoEn: asistente.firmadoEn,
      orden: asistente.orden,
    };
  }

  private async asegurarJornadaGrupal(jornadaId: string): Promise<Jornada> {
    const jornada = await this.buscarJornada(jornadaId);
    if (jornada.tipo !== TipoJornada.GRUPAL) {
      throw new BadRequestException(
        'La lista de asistencia solo aplica a jornadas grupales',
      );
    }
    return jornada;
  }

  private validarFirmaDataUrl(firma?: string | null): void {
    if (firma == null || firma === '') return;
    if (!firma.startsWith('data:image/')) {
      throw new BadRequestException(
        'La firma debe ser una imagen en formato data URL',
      );
    }
    // ~1.5 MB en base64 como techo razonable para firmas
    if (firma.length > 2_000_000) {
      throw new BadRequestException('La firma es demasiado grande');
    }
  }

  private async validarActividadesJornada(
    proyectoId: string,
    actividades: ActividadJornadaDto[],
  ): Promise<Partial<JornadaActividad>[]> {
    const lineas: Partial<JornadaActividad>[] = [];

    for (let i = 0; i < actividades.length; i++) {
      const item = actividades[i];
      const actividad = await this.actividadRepository.findOne({
        where: { id: item.actividadId, proyecto: { id: proyectoId } },
      });

      if (!actividad) {
        throw new BadRequestException(
          `Actividad ${item.actividadId} no pertenece al proyecto`,
        );
      }

      if (item.subactividadId) {
        const sub = await this.subactividadRepository.findOne({
          where: {
            id: item.subactividadId,
            actividad: { id: item.actividadId },
          },
        });

        if (!sub) {
          throw new BadRequestException(
            `Subactividad ${item.subactividadId} no pertenece a la actividad`,
          );
        }
      }

      lineas.push({
        actividad: { id: item.actividadId } as Actividad,
        subactividad: item.subactividadId
          ? ({ id: item.subactividadId } as Subactividad)
          : undefined,
        estadoEjecucion: EstadoEjecucionJornada.PENDIENTE,
        orden: i,
      });
    }

    return lineas;
  }

  private esParticipanteJornada(jornada: Jornada, usuario: Usuario): boolean {
    return (
      jornada.tecnicoResponsable?.id === usuario.id ||
      (jornada.equipo ?? []).some((u) => u.id === usuario.id)
    );
  }

  /** Crear jornadas: gestiona el proyecto o al menos está asignado a él. */
  private async assertPuedeOperarProyecto(
    usuario: Usuario,
    proyectoId: string,
  ): Promise<void> {
    if (
      await this.alcanceTerritorialService.puedeGestionarProyecto(
        usuario,
        proyectoId,
      )
    ) {
      return;
    }
    await this.alcanceTerritorialService.assertProyectoVisible(
      usuario,
      proyectoId,
    );
  }

  /** Carga la jornada y valida que el usuario pueda consultarla u operarla. */
  async assertAccesoJornada(id: string, usuario: Usuario): Promise<void> {
    const jornada = await this.jornadaRepository.findOne({
      where: { id },
      relations: { proyecto: true, tecnicoResponsable: true, equipo: true },
    });
    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }
    await this.assertPuedeVerJornada(jornada, usuario);
  }

  /**
   * El técnico solo registra la ejecución de su jornada (cantidad,
   * observaciones, coordenadas). Programación, lugar, meta, formulario,
   * beneficiarios y equipo los define quien coordina el proyecto.
   */
  assertEdicionPermitida(dto: ActualizarJornadaDto, usuario: Usuario): void {
    if (!usuarioSoloJornadasAsignadas(usuario)) return;
    const permitidos = new Set([
      'cantidadEjecutada',
      'observaciones',
      'latitud',
      'longitud',
    ]);
    const bloqueados = Object.entries(dto)
      .filter(([clave, valor]) => valor !== undefined && !permitidos.has(clave))
      .map(([clave]) => clave);
    if (bloqueados.length) {
      throw new ForbiddenException(
        'Tu rol solo puede registrar la ejecución de la jornada (cantidad, observaciones y ubicación)',
      );
    }
  }

  /** Asignar equipo o beneficiarios es tarea de coordinación, no del técnico. */
  assertNoTecnico(usuario: Usuario): void {
    if (usuarioSoloJornadasAsignadas(usuario)) {
      throw new ForbiddenException(
        'Tu rol no puede modificar la asignación de la jornada',
      );
    }
  }

  /** Técnico: solo sus jornadas. Resto: jornadas de proyectos a su alcance. */
  private async assertPuedeVerJornada(
    jornada: Jornada,
    usuario: Usuario,
  ): Promise<void> {
    if (usuarioTieneAccesoTotal(usuario)) return;
    if (this.esParticipanteJornada(jornada, usuario)) return;
    if (!usuarioSoloJornadasAsignadas(usuario) && jornada.proyecto?.id) {
      const visibles =
        await this.alcanceTerritorialService.idsProyectosVisibles(usuario);
      if (!visibles || visibles.includes(jornada.proyecto.id)) return;
      if (
        await this.alcanceTerritorialService.puedeGestionarProyecto(
          usuario,
          jornada.proyecto.id,
        )
      ) {
        return;
      }
    }
    throw new ForbiddenException('No tiene acceso a esta jornada');
  }

  private async verificarPermisoEstado(
    jornada: Jornada,
    usuarioActual: Usuario,
  ): Promise<void> {
    if (
      usuarioTieneAccesoTotal(usuarioActual) ||
      usuarioEsCoordinacion(usuarioActual) ||
      this.esParticipanteJornada(jornada, usuarioActual)
    ) {
      return;
    }

    const proyectoId = jornada.proyecto?.id;
    const gestiona =
      !!proyectoId &&
      (await this.alcanceTerritorialService.puedeGestionarProyecto(
        usuarioActual,
        proyectoId,
      ));

    if (!gestiona) {
      throw new ForbiddenException(
        'Solo el personal de campo asignado, coordinador o administrador puede cambiar el estado',
      );
    }
  }

  private async buscarJornada(id: string): Promise<Jornada> {
    const jornada = await this.jornadaRepository.findOne({ where: { id } });

    if (!jornada) {
      throw new NotFoundException(`Jornada ${id} no encontrada`);
    }

    return jornada;
  }

  private formatoFechaTitulo(fechaIso: string): string {
    const [anio, mes, dia] = fechaIso.slice(0, 10).split('-');
    if (!anio || !mes || !dia) return fechaIso;
    return `${dia}/${mes}/${anio}`;
  }

  private aDiaIso(valor: string | Date): string {
    if (typeof valor === 'string') {
      return valor.slice(0, 10);
    }
    const anio = valor.getUTCFullYear();
    const mes = String(valor.getUTCMonth() + 1).padStart(2, '0');
    const dia = String(valor.getUTCDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }

  private validarFechaDentroDelProyecto(
    fecha: string,
    proyecto: Pick<Proyecto, 'fechaInicio' | 'fechaFin'>,
  ): void {
    const dia = this.aDiaIso(fecha);

    if (proyecto.fechaInicio) {
      const inicio = this.aDiaIso(proyecto.fechaInicio);
      if (dia < inicio) {
        throw new BadRequestException(
          `La fecha de la jornada no puede ser anterior al inicio del proyecto (${this.formatoFechaTitulo(inicio)})`,
        );
      }
    }

    if (proyecto.fechaFin) {
      const fin = this.aDiaIso(proyecto.fechaFin);
      if (dia > fin) {
        throw new BadRequestException(
          `La fecha de la jornada no puede ser posterior al fin del proyecto (${this.formatoFechaTitulo(fin)})`,
        );
      }
    }
  }
}
