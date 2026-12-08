import { AplicacionLineaBaseService } from '../linea-base/aplicacion-linea-base.service';
import { esLineaBase } from '../jornadas/utils/fase-jornada';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { AccionAuditoria } from '../common/workflow/accion-auditoria.enum';
import { EntidadRevisable } from '../common/workflow/entidad-revisable.enum';
import { EstadoFuncional } from '../common/workflow/estado-funcional.enum';
import {
  estadoEditable,
  transicionarEstado,
} from '../common/workflow/maquina-estados';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CronologiaService } from '../cronologia/cronologia.service';
import { DocumentosService } from '../documentos/documentos.service';
import { EstadoVersionDocumento } from '../documentos/enums/estado-version-documento.enum';
import { Documento } from '../documentos/entities/documento.entity';
import { DocumentoVersion } from '../documentos/entities/documento-version.entity';
import { Evidencia } from '../evidencias/entities/evidencia.entity';
import { Jornada } from '../jornadas/entities/jornada.entity';
import { EstadoJornada } from '../jornadas/enums/estado-jornada.enum';
import { RolSistema } from '../usuarios/catalogo-permisos';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { AlcanceTerritorialService } from '../usuarios/alcance-territorial.service';
import { NivelAccesoRol } from '../usuarios/enums/nivel-acceso-rol.enum';
import {
  nivelAccesoUsuario,
  usuarioGestionaProyectos,
  usuarioSoloJornadasAsignadas,
  usuarioTieneAccesoTotal,
  usuarioTieneAlgunPermiso,
} from '../usuarios/utils/permisos-usuario';
import { CadenaRevisionService } from './cadena-revision.service';
import {
  AprobarDto,
  FiltrosBandejaDto,
  RechazarDto,
  ReenviarRevisionDto,
} from './dto/aprobaciones.dto';
import { Approval } from './entities/approval.entity';
import { PasoRevisionJornada } from './entities/paso-revision-jornada.entity';
import { EstadoRechazo, Rejection } from './entities/rejection.entity';
import { EstadoPasoRevision } from './enums/estado-paso-revision.enum';
import { ModoRevision } from './enums/modo-revision.enum';

const ROLES_APROBADORES: RolSistema[] = [
  RolSistema.COORDINADOR_ZONA,
  RolSistema.COORDINADOR_DEPARTAMENTAL,
  RolSistema.ADMINISTRADOR,
  RolSistema.CUANTIVA,
];

@Injectable()
export class AprobacionesService {
  constructor(
    @InjectRepository(Jornada)
    private readonly jornadaRepo: Repository<Jornada>,
    @InjectRepository(Evidencia)
    private readonly evidenciaRepo: Repository<Evidencia>,
    @InjectRepository(Documento)
    private readonly documentoRepo: Repository<Documento>,
    @InjectRepository(DocumentoVersion)
    private readonly versionRepo: Repository<DocumentoVersion>,
    @InjectRepository(Approval)
    private readonly approvalRepo: Repository<Approval>,
    @InjectRepository(Rejection)
    private readonly rejectionRepo: Repository<Rejection>,
    private readonly auditoriaService: AuditoriaService,
    private readonly documentosService: DocumentosService,
    private readonly aplicacionLineaBase: AplicacionLineaBaseService,
    private readonly cronologiaService: CronologiaService,
    private readonly alcanceTerritorialService: AlcanceTerritorialService,
    private readonly cadena: CadenaRevisionService,
    private readonly dataSource: DataSource,
  ) {}

  private nombresRol(usuario: Usuario): string[] {
    return (usuario.roles ?? []).map((r) => r.nombre);
  }

  private esAprobador(usuario: Usuario): boolean {
    if (usuarioTieneAccesoTotal(usuario)) return true;
    if (
      this.nombresRol(usuario).some((n) =>
        ROLES_APROBADORES.includes(n as RolSistema),
      )
    ) {
      return true;
    }
    // Roles por nivel de acceso (p. ej. Coordinador de proyecto o roles
    // personalizados): aprueban si gestionan proyectos y la matriz lo permite.
    return (
      usuarioGestionaProyectos(usuario) &&
      usuarioTieneAlgunPermiso(usuario, [
        'jornadas.aprobar',
        'jornadas.rechazar',
      ])
    );
  }

  private esCampo(usuario: Usuario): boolean {
    return usuarioSoloJornadasAsignadas(usuario) && !this.esAprobador(usuario);
  }

  /** Quien opera por proyectos asignados solo revisa jornadas de esos proyectos. */
  private async assertAlcanceRevision(
    jornada: Jornada | null | undefined,
    usuario: Usuario,
  ): Promise<void> {
    if (nivelAccesoUsuario(usuario) !== NivelAccesoRol.PROYECTOS_ASIGNADOS) {
      return;
    }
    const proyectoId = jornada?.proyecto?.id;
    if (!proyectoId) return;
    await this.alcanceTerritorialService.assertPuedeGestionarProyecto(
      usuario,
      proyectoId,
    );
  }

  async enviarARevision(jornadaId: string, usuario: Usuario, notas?: string) {
    const jornada = await this.cargarJornada(jornadaId);

    if (!jornada.requiereRevision) {
      throw new BadRequestException(
        'Esta jornada no requiere revisión. Usa «Subir al proyecto» para confirmarla.',
      );
    }

    if (
      this.esCampo(usuario) &&
      jornada.tecnicoResponsable?.id !== usuario.id &&
      !(jornada.equipo ?? []).some((u) => u.id === usuario.id)
    ) {
      throw new ForbiddenException(
        'Solo el técnico responsable o equipo puede enviar a revisión',
      );
    }

    const { documento, version } =
      await this.documentosService.generarOVersionar(jornadaId, usuario, {
        changeReason: notas,
      });

    const anterior = await this.dataSource.transaction(async (manager) => {
      const bloqueada = await this.cadena.bloquearJornada(manager, jornadaId);
      const desde = bloqueada.estadoFuncional;
      if (desde !== EstadoFuncional.EN_REVISION) {
        bloqueada.revisionContenido = (bloqueada.revisionContenido ?? 0) + 1;
        await this.cadena.capturarPasos(
          manager,
          bloqueada,
          bloqueada.revisionContenido,
        );
        bloqueada.estadoFuncional = transicionarEstado(
          desde,
          EstadoFuncional.EN_REVISION,
          { permitirAtajosOnline: true },
        );
        await manager.save(Jornada, bloqueada);
      }
      jornada.estadoFuncional = bloqueada.estadoFuncional;
      jornada.revisionContenido = bloqueada.revisionContenido;
      return desde;
    });

    documento.estadoFuncional = EstadoFuncional.EN_REVISION;
    await this.documentoRepo.save(documento);

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.JORNADA,
      entityId: jornada.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: jornada.estadoFuncional,
      reason: notas ?? 'Envío a revisión',
      action: AccionAuditoria.SUBMIT_FOR_REVIEW,
      user: usuario,
      projectId: jornada.proyecto.id,
      jornadaId: jornada.id,
      documentId: documento.id,
      documentVersionId: version.id,
    });

    await this.cronologiaService.registrar({
      actorId: usuario.id,
      proyectoId: jornada.proyecto.id,
      accion: 'JORNADA_ENVIADA_REVISION',
      entidadTipo: 'jornada',
      entidadId: jornada.id,
      titulo: 'Envió jornada a revisión',
      detalle: {
        origen: 'api',
        documentoId: documento.id,
        versionId: version.id,
      },
    });

    return {
      jornadaId: jornada.id,
      estadoFuncional: jornada.estadoFuncional,
      documentoId: documento.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
    };
  }

  /**
   * Confirma una jornada que no requiere revisión: pasa a APROBADO
   * y cuenta hacia el avance de la meta sin pasar por bandeja.
   */
  async subirAProyecto(jornadaId: string, usuario: Usuario, notas?: string) {
    const jornada = await this.cargarJornada(jornadaId);

    if (jornada.requiereRevision) {
      throw new BadRequestException(
        'Esta jornada requiere revisión del supervisor. Usa «Enviar a revisión».',
      );
    }

    if (
      this.esCampo(usuario) &&
      jornada.tecnicoResponsable?.id !== usuario.id &&
      !(jornada.equipo ?? []).some((u) => u.id === usuario.id)
    ) {
      throw new ForbiddenException(
        'Solo el técnico responsable o equipo puede subir la jornada al proyecto',
      );
    }

    if (jornada.estadoFuncional === EstadoFuncional.APROBADO) {
      throw new BadRequestException(
        'La jornada ya está confirmada en el proyecto',
      );
    }

    const estadosPermitidos = [
      EstadoFuncional.BORRADOR,
      EstadoFuncional.CAPTURADO,
      EstadoFuncional.SINCRONIZADO,
    ];
    if (!estadosPermitidos.includes(jornada.estadoFuncional)) {
      throw new BadRequestException(
        `No se puede subir al proyecto desde el estado ${jornada.estadoFuncional}`,
      );
    }

    const anterior = jornada.estadoFuncional;
    jornada.estadoFuncional = transicionarEstado(
      anterior,
      EstadoFuncional.APROBADO,
      { permitirAtajosOnline: true },
    );
    if (jornada.estado !== EstadoJornada.CANCELADA) {
      jornada.estado = EstadoJornada.COMPLETADA;
    }
    if (esLineaBase(jornada)) {
      await this.dataSource.transaction(async (manager) => {
        await manager.save(Jornada, jornada);
        await this.aplicacionLineaBase.aplicar(manager, jornada.id, usuario.id);
      });
    } else {
      await this.jornadaRepo.save(jornada);
    }

    const { documento, version } =
      await this.documentosService.generarOVersionar(jornadaId, usuario, {
        changeReason: notas ?? 'Subida al proyecto sin revisión',
      });

    version.status = EstadoVersionDocumento.APROBADO;
    await this.versionRepo.save(version);
    documento.estadoFuncional = EstadoFuncional.APROBADO;
    await this.documentoRepo.save(documento);

    const approval = this.approvalRepo.create({
      entityType: EntidadRevisable.JORNADA,
      entityId: jornada.id,
      projectId: jornada.proyecto.id,
      jornadaId: jornada.id,
      documentId: documento.id,
      documentVersionId: version.id,
      approvedBy: usuario.id,
      notes: notas ?? 'Confirmada por el técnico (sin revisión)',
    });
    await this.approvalRepo.save(approval);

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.JORNADA,
      entityId: jornada.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: jornada.estadoFuncional,
      reason: notas ?? 'Subida al proyecto sin revisión',
      action: AccionAuditoria.APPROVE,
      user: usuario,
      projectId: jornada.proyecto.id,
      jornadaId: jornada.id,
      documentId: documento.id,
      documentVersionId: version.id,
    });

    await this.cronologiaService.registrar({
      actorId: usuario.id,
      proyectoId: jornada.proyecto.id,
      accion: 'JORNADA_SUBIDA_PROYECTO',
      entidadTipo: 'jornada',
      entidadId: jornada.id,
      titulo: 'Subió jornada al proyecto',
      detalle: {
        origen: 'api',
        documentoId: documento.id,
        versionId: version.id,
      },
    });

    return {
      jornadaId: jornada.id,
      estadoFuncional: jornada.estadoFuncional,
      documentoId: documento.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
    };
  }

  async reenviarARevision(
    jornadaId: string,
    usuario: Usuario,
    dto: ReenviarRevisionDto,
  ) {
    const jornada = await this.cargarJornada(jornadaId);

    if (!jornada.requiereRevision) {
      throw new BadRequestException('Esta jornada no usa flujo de revisión');
    }

    if (
      jornada.estadoFuncional !== EstadoFuncional.RECHAZADO &&
      jornada.estadoFuncional !== EstadoFuncional.EN_CORRECCION
    ) {
      throw new BadRequestException(
        'Solo se puede reenviar una jornada rechazada o en corrección',
      );
    }

    const { documento, version } =
      await this.documentosService.generarOVersionar(jornadaId, usuario, {
        changeReason: dto.changeReason,
        forzarNuevaVersion: true,
      });

    const anterior = await this.dataSource.transaction(async (manager) => {
      const bloqueada = await this.cadena.bloquearJornada(manager, jornadaId);
      if (
        bloqueada.estadoFuncional !== EstadoFuncional.RECHAZADO &&
        bloqueada.estadoFuncional !== EstadoFuncional.EN_CORRECCION
      ) {
        throw new BadRequestException(
          'La jornada ya no está rechazada ni en corrección',
        );
      }
      const desde = bloqueada.estadoFuncional;
      if (bloqueada.estadoFuncional === EstadoFuncional.RECHAZADO) {
        bloqueada.estadoFuncional = transicionarEstado(
          EstadoFuncional.RECHAZADO,
          EstadoFuncional.EN_CORRECCION,
        );
      }
      const nivel = await this.cadena.nivelRechazoAbierto(manager, jornadaId);
      bloqueada.revisionContenido = (bloqueada.revisionContenido ?? 0) + 1;
      if (
        (await this.cadena.modo(manager, jornadaId)) === ModoRevision.NIVELES &&
        nivel != null
      ) {
        await this.cadena.reiniciarDesdeNivel(
          manager,
          jornadaId,
          nivel,
          bloqueada.revisionContenido,
        );
      }
      bloqueada.estadoFuncional = transicionarEstado(
        EstadoFuncional.EN_CORRECCION,
        EstadoFuncional.EN_REVISION,
      );
      await manager.save(Jornada, bloqueada);

      const abiertos = await manager.find(Rejection, {
        where: {
          jornadaId,
          status: EstadoRechazo.OPEN,
          entityType: In([
            EntidadRevisable.JORNADA,
            EntidadRevisable.DOCUMENTO,
          ]),
        },
      });
      for (const r of abiertos) {
        r.status = EstadoRechazo.RESOLVED;
        r.resolvedAt = new Date();
        r.resolvedBy = usuario.id;
        r.resolutionVersionId = version.id;
      }
      if (abiertos.length) await manager.save(Rejection, abiertos);

      jornada.estadoFuncional = bloqueada.estadoFuncional;
      return desde;
    });

    documento.estadoFuncional = EstadoFuncional.EN_REVISION;
    await this.documentoRepo.save(documento);

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.JORNADA,
      entityId: jornada.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: jornada.estadoFuncional,
      reason: dto.changeReason,
      action: AccionAuditoria.RESUBMIT,
      user: usuario,
      projectId: jornada.proyecto.id,
      jornadaId: jornada.id,
      documentId: documento.id,
      documentVersionId: version.id,
    });

    await this.cronologiaService.registrar({
      actorId: usuario.id,
      proyectoId: jornada.proyecto.id,
      accion: 'JORNADA_REENVIADA_REVISION',
      entidadTipo: 'jornada',
      entidadId: jornada.id,
      titulo: 'Reenvió jornada a revisión tras corrección',
      detalle: {
        origen: 'api',
        versionId: version.id,
        changeReason: dto.changeReason,
      },
    });

    return {
      jornadaId: jornada.id,
      estadoFuncional: jornada.estadoFuncional,
      documentoId: documento.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
    };
  }

  async aprobar(dto: AprobarDto, usuario: Usuario) {
    const esJornada = dto.entityType === EntidadRevisable.JORNADA;
    if (!esJornada && !this.esAprobador(usuario)) {
      throw new ForbiddenException('No tiene permiso para aprobar');
    }
    // Nunca aceptar approvedBy del cliente: se usa usuario autenticado.

    if (dto.entityType === EntidadRevisable.JORNADA) {
      return this.aprobarJornada(dto.entityId, usuario, dto);
    }
    if (dto.entityType === EntidadRevisable.DOCUMENTO) {
      return this.aprobarDocumento(dto.entityId, usuario, dto);
    }
    if (dto.entityType === EntidadRevisable.EVIDENCIA) {
      return this.aprobarEvidencia(dto.entityId, usuario, dto);
    }
    throw new BadRequestException('Tipo de entidad no soportado');
  }

  async rechazar(dto: RechazarDto, usuario: Usuario) {
    const esJornada = dto.entityType === EntidadRevisable.JORNADA;
    if (!esJornada && !this.esAprobador(usuario)) {
      throw new ForbiddenException('No tiene permiso para rechazar');
    }

    if (dto.entityType === EntidadRevisable.JORNADA) {
      return this.rechazarJornada(dto, usuario);
    }
    if (dto.entityType === EntidadRevisable.DOCUMENTO) {
      return this.rechazarDocumento(dto, usuario);
    }
    if (dto.entityType === EntidadRevisable.EVIDENCIA) {
      return this.rechazarEvidencia(dto, usuario);
    }
    throw new BadRequestException('Tipo de entidad no soportado');
  }

  private async aprobarJornada(
    jornadaId: string,
    usuario: Usuario,
    dto: AprobarDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const jornada = await this.cadena.bloquearJornada(manager, jornadaId);
      await this.assertAlcanceRevision(jornada, usuario);
      this.bloquearAutoAprobacion(jornada, usuario);
      this.cadena.confirmarEnRevision(jornada);

      const evidenciasAbiertas = await manager.count(Rejection, {
        where: {
          jornadaId,
          entityType: EntidadRevisable.EVIDENCIA,
          status: EstadoRechazo.OPEN,
        },
      });
      if (evidenciasAbiertas > 0) {
        throw new BadRequestException(
          'No se puede aprobar: hay evidencias con rechazo abierto',
        );
      }

      const modo = await this.cadena.modo(manager, jornadaId);
      let nivel: number | null = null;
      let esUltimo = true;
      if (modo === ModoRevision.NIVELES) {
        const paso = await this.cadena.bloquearPasoPendiente(
          manager,
          jornadaId,
        );
        await this.cadena.exigirCandidato(manager, jornada, paso, usuario);
        const pendientes = await manager.count(PasoRevisionJornada, {
          where: { jornadaId, estado: EstadoPasoRevision.PENDIENTE },
        });
        esUltimo = pendientes <= 1;
        nivel = paso.orden;
        await this.cadena.marcarPaso(
          manager,
          paso,
          EstadoPasoRevision.APROBADO,
          usuario.id,
          jornada.revisionContenido || 1,
        );
      } else if (!this.esAprobador(usuario)) {
        throw new ForbiddenException('No tiene permiso para aprobar');
      }

      const docs = await manager.find(Documento, { where: { jornadaId } });
      let versionId = dto.documentVersionId ?? null;
      let documentId: string | null = null;

      if (esUltimo && docs.length) {
        const doc = docs[0];
        documentId = doc.id;
        const vigente =
          (versionId
            ? await manager.findOne(DocumentoVersion, {
                where: { id: versionId },
              })
            : null) ??
          (doc.versionVigenteId
            ? await manager.findOne(DocumentoVersion, {
                where: { id: doc.versionVigenteId },
              })
            : null);
        if (!vigente) {
          throw new BadRequestException(
            'No hay versión de documento para aprobar',
          );
        }
        versionId = vigente.id;
        vigente.status = EstadoVersionDocumento.APROBADO;
        await manager.save(DocumentoVersion, vigente);
        doc.estadoFuncional = EstadoFuncional.APROBADO;
        await manager.save(Documento, doc);
      } else if (docs.length) {
        documentId = docs[0].id;
        versionId = docs[0].versionVigenteId;
      }

      const anterior = jornada.estadoFuncional;
      if (esUltimo) {
        jornada.estadoFuncional = transicionarEstado(
          anterior,
          EstadoFuncional.APROBADO,
          { permitirAtajosOnline: false },
        );
        if (jornada.estado !== EstadoJornada.CANCELADA) {
          jornada.estado = EstadoJornada.COMPLETADA;
        }
        await manager.save(Jornada, jornada);
        if (esLineaBase(jornada)) {
          // Misma transacción: si falla la ficha, no queda aprobada a medias.
          await this.aplicacionLineaBase.aplicar(
            manager,
            jornada.id,
            usuario.id,
          );
        }
      }

      const approval = await manager.save(
        manager.create(Approval, {
          entityType: EntidadRevisable.JORNADA,
          entityId: jornada.id,
          projectId: jornada.proyecto.id,
          jornadaId: jornada.id,
          documentId,
          documentVersionId: versionId,
          approvedBy: usuario.id,
          notes: dto.notes ?? null,
          nivel,
        }),
      );

      await this.auditoriaService.registrar({
        entityType: EntidadRevisable.JORNADA,
        entityId: jornada.id,
        field: 'estadoFuncional',
        previousValue: anterior,
        newValue: jornada.estadoFuncional,
        reason:
          dto.notes ??
          (nivel != null ? `Aprobación del nivel ${nivel}` : 'Aprobación'),
        action: AccionAuditoria.APPROVE,
        user: usuario,
        projectId: jornada.proyecto.id,
        jornadaId: jornada.id,
        documentId,
        documentVersionId: versionId,
      });

      await this.cronologiaService.registrar({
        actorId: usuario.id,
        proyectoId: jornada.proyecto.id,
        accion: 'JORNADA_APROBADA',
        entidadTipo: 'jornada',
        entidadId: jornada.id,
        titulo:
          nivel != null ? `Aprobó el nivel ${nivel}` : 'Aprobó la jornada',
        detalle: {
          origen: 'api',
          approvalId: approval.id,
          documentVersionId: versionId,
          nivel,
        },
      });

      return { approval, estadoFuncional: jornada.estadoFuncional, nivel };
    });
  }

  private async aprobarDocumento(
    documentoId: string,
    usuario: Usuario,
    dto: AprobarDto,
  ) {
    const doc = await this.documentoRepo.findOne({
      where: { id: documentoId },
      relations: { jornada: { proyecto: true, tecnicoResponsable: true } },
    });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    await this.assertAlcanceRevision(doc.jornada, usuario);
    this.bloquearAutoAprobacion(doc.jornada, usuario);

    const version =
      (dto.documentVersionId
        ? await this.versionRepo.findOne({
            where: { id: dto.documentVersionId },
          })
        : null) ??
      (doc.versionVigenteId
        ? await this.versionRepo.findOne({
            where: { id: doc.versionVigenteId },
          })
        : null);
    if (!version) {
      throw new BadRequestException('Versión de documento no encontrada');
    }

    const anterior = doc.estadoFuncional;
    doc.estadoFuncional = EstadoFuncional.APROBADO;
    version.status = EstadoVersionDocumento.APROBADO;
    await this.versionRepo.save(version);
    await this.documentoRepo.save(doc);

    const approval = await this.approvalRepo.save(
      this.approvalRepo.create({
        entityType: EntidadRevisable.DOCUMENTO,
        entityId: doc.id,
        projectId: doc.proyectoId,
        jornadaId: doc.jornadaId,
        documentId: doc.id,
        documentVersionId: version.id,
        approvedBy: usuario.id,
        notes: dto.notes ?? null,
      }),
    );

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.DOCUMENTO,
      entityId: doc.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: EstadoFuncional.APROBADO,
      reason: dto.notes ?? 'Aprobación de documento',
      action: AccionAuditoria.APPROVE,
      user: usuario,
      projectId: doc.proyectoId,
      jornadaId: doc.jornadaId,
      documentId: doc.id,
      documentVersionId: version.id,
    });

    return {
      approval,
      estadoFuncional: doc.estadoFuncional,
      versionId: version.id,
    };
  }

  private async aprobarEvidencia(
    evidenciaId: string,
    usuario: Usuario,
    dto: AprobarDto,
  ) {
    const evidencia = await this.evidenciaRepo.findOne({
      where: { id: evidenciaId },
      relations: { jornada: { proyecto: true, tecnicoResponsable: true } },
    });
    if (!evidencia) throw new NotFoundException('Evidencia no encontrada');
    await this.assertAlcanceRevision(evidencia.jornada, usuario);
    this.bloquearAutoAprobacion(evidencia.jornada, usuario);

    const anterior = evidencia.estadoFuncional;
    evidencia.estadoFuncional = EstadoFuncional.APROBADO;
    await this.evidenciaRepo.save(evidencia);

    const approval = await this.approvalRepo.save(
      this.approvalRepo.create({
        entityType: EntidadRevisable.EVIDENCIA,
        entityId: evidencia.id,
        projectId: evidencia.jornada.proyecto.id,
        jornadaId: evidencia.jornada.id,
        approvedBy: usuario.id,
        notes: dto.notes ?? null,
      }),
    );

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.EVIDENCIA,
      entityId: evidencia.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: EstadoFuncional.APROBADO,
      reason: dto.notes ?? 'Aprobación de evidencia',
      action: AccionAuditoria.APPROVE,
      user: usuario,
      projectId: evidencia.jornada.proyecto.id,
      jornadaId: evidencia.jornada.id,
    });

    return { approval, estadoFuncional: evidencia.estadoFuncional };
  }

  private async rechazarJornada(dto: RechazarDto, usuario: Usuario) {
    return this.dataSource.transaction(async (manager) => {
      const jornada = await this.cadena.bloquearJornada(manager, dto.entityId);
      await this.assertAlcanceRevision(jornada, usuario);
      this.cadena.confirmarEnRevision(jornada);

      let nivel: number | null = null;
      if (
        (await this.cadena.modo(manager, jornada.id)) === ModoRevision.NIVELES
      ) {
        const paso = await this.cadena.bloquearPasoPendiente(
          manager,
          jornada.id,
        );
        await this.cadena.exigirCandidato(manager, jornada, paso, usuario);
        nivel = paso.orden;
        await this.cadena.marcarPaso(
          manager,
          paso,
          EstadoPasoRevision.RECHAZADO,
          usuario.id,
          jornada.revisionContenido || 1,
        );
      } else if (!this.esAprobador(usuario)) {
        throw new ForbiddenException('No tiene permiso para rechazar');
      }

      const anterior = jornada.estadoFuncional;
      jornada.estadoFuncional = transicionarEstado(
        anterior,
        EstadoFuncional.RECHAZADO,
      );
      await manager.save(Jornada, jornada);

      const docs = await manager.find(Documento, {
        where: { jornadaId: jornada.id },
      });
      for (const doc of docs) {
        doc.estadoFuncional = EstadoFuncional.RECHAZADO;
        if (doc.versionVigenteId) {
          await manager.update(DocumentoVersion, doc.versionVigenteId, {
            status: EstadoVersionDocumento.RECHAZADO,
          });
        }
      }
      if (docs.length) await manager.save(Documento, docs);

      const rejection = await manager.save(
        manager.create(Rejection, {
          entityType: EntidadRevisable.JORNADA,
          entityId: jornada.id,
          projectId: jornada.proyecto.id,
          jornadaId: jornada.id,
          documentId: docs[0]?.id ?? null,
          rejectedBy: usuario.id,
          category: dto.category,
          reason: dto.reason,
          requestedCorrection: dto.requestedCorrection,
          status: EstadoRechazo.OPEN,
          nivel,
        }),
      );

      await this.auditoriaService.registrar({
        entityType: EntidadRevisable.JORNADA,
        entityId: jornada.id,
        field: 'estadoFuncional',
        previousValue: anterior,
        newValue: EstadoFuncional.RECHAZADO,
        reason: dto.reason,
        action: AccionAuditoria.REJECT,
        user: usuario,
        projectId: jornada.proyecto.id,
        jornadaId: jornada.id,
      });

      await this.cronologiaService.registrar({
        actorId: usuario.id,
        proyectoId: jornada.proyecto.id,
        accion: 'JORNADA_RECHAZADA',
        entidadTipo: 'jornada',
        entidadId: jornada.id,
        titulo: 'Rechazó la jornada',
        detalle: {
          origen: 'api',
          category: dto.category,
          requestedCorrection: dto.requestedCorrection,
          rejectionId: rejection.id,
          nivel,
        },
      });

      return { rejection, estadoFuncional: jornada.estadoFuncional, nivel };
    });
  }

  private async rechazarDocumento(dto: RechazarDto, usuario: Usuario) {
    const doc = await this.documentoRepo.findOne({
      where: { id: dto.entityId },
      relations: { jornada: { proyecto: true } },
    });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    await this.assertAlcanceRevision(doc.jornada, usuario);
    const nivel = await this.rechazarPasoDeCadena(doc.jornadaId, usuario);

    const anterior = doc.estadoFuncional;
    doc.estadoFuncional = EstadoFuncional.RECHAZADO;
    if (doc.versionVigenteId) {
      await this.versionRepo.update(doc.versionVigenteId, {
        status: EstadoVersionDocumento.RECHAZADO,
      });
    }
    await this.documentoRepo.save(doc);

    const jornada = await this.cargarJornada(doc.jornadaId);
    if (jornada.estadoFuncional === EstadoFuncional.EN_REVISION) {
      jornada.estadoFuncional = EstadoFuncional.EN_CORRECCION;
      await this.jornadaRepo.save(jornada);
    }

    const rejection = await this.rejectionRepo.save(
      this.rejectionRepo.create({
        entityType: EntidadRevisable.DOCUMENTO,
        entityId: doc.id,
        projectId: doc.proyectoId,
        jornadaId: doc.jornadaId,
        documentId: doc.id,
        rejectedBy: usuario.id,
        category: dto.category,
        reason: dto.reason,
        requestedCorrection: dto.requestedCorrection,
        status: EstadoRechazo.OPEN,
        nivel,
      }),
    );

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.DOCUMENTO,
      entityId: doc.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: EstadoFuncional.RECHAZADO,
      reason: dto.reason,
      action: AccionAuditoria.REJECT,
      user: usuario,
      projectId: doc.proyectoId,
      jornadaId: doc.jornadaId,
      documentId: doc.id,
    });

    return { rejection, estadoFuncional: doc.estadoFuncional };
  }

  private async rechazarEvidencia(dto: RechazarDto, usuario: Usuario) {
    const evidencia = await this.evidenciaRepo.findOne({
      where: { id: dto.entityId },
      relations: { jornada: { proyecto: true } },
    });
    if (!evidencia) throw new NotFoundException('Evidencia no encontrada');
    await this.assertAlcanceRevision(evidencia.jornada, usuario);
    const nivel = await this.rechazarPasoDeCadena(
      evidencia.jornada.id,
      usuario,
    );

    const anterior = evidencia.estadoFuncional;
    evidencia.estadoFuncional = EstadoFuncional.RECHAZADO;
    await this.evidenciaRepo.save(evidencia);

    const jornada = evidencia.jornada;
    if (
      jornada.estadoFuncional === EstadoFuncional.EN_REVISION ||
      jornada.estadoFuncional === EstadoFuncional.APROBADO
    ) {
      jornada.estadoFuncional = EstadoFuncional.EN_CORRECCION;
      await this.jornadaRepo.save(jornada);
    }

    const docs = await this.documentoRepo.find({
      where: { jornadaId: jornada.id },
    });
    for (const doc of docs) {
      if (doc.estadoFuncional === EstadoFuncional.EN_REVISION) {
        doc.estadoFuncional = EstadoFuncional.EN_CORRECCION;
      }
    }
    if (docs.length) await this.documentoRepo.save(docs);

    const rejection = await this.rejectionRepo.save(
      this.rejectionRepo.create({
        entityType: EntidadRevisable.EVIDENCIA,
        entityId: evidencia.id,
        projectId: jornada.proyecto.id,
        jornadaId: jornada.id,
        evidenceId: evidencia.id,
        documentId: docs[0]?.id ?? null,
        rejectedBy: usuario.id,
        category: dto.category,
        reason: dto.reason,
        requestedCorrection: dto.requestedCorrection,
        status: EstadoRechazo.OPEN,
        nivel,
      }),
    );

    await this.auditoriaService.registrar({
      entityType: EntidadRevisable.EVIDENCIA,
      entityId: evidencia.id,
      field: 'estadoFuncional',
      previousValue: anterior,
      newValue: EstadoFuncional.RECHAZADO,
      reason: dto.reason,
      action: AccionAuditoria.REJECT,
      user: usuario,
      projectId: jornada.proyecto.id,
      jornadaId: jornada.id,
    });

    return { rejection, estadoFuncional: evidencia.estadoFuncional };
  }

  async bandeja(usuario: Usuario, filtros: FiltrosBandejaDto) {
    // El técnico siempre ve su propia bandeja, aunque pida otra vista.
    const vista = this.esCampo(usuario)
      ? 'tecnico'
      : (filtros.vista ??
        (this.esAprobador(usuario) ? 'supervisor' : 'tecnico'));

    const pagina = filtros.pagina ?? 1;
    const limite = filtros.limite ?? 30;

    // Estados que abarca la vista. Los contadores siempre se calculan sobre
    // todos ellos (no sobre el filtro de estado ni sobre la página), para que
    // cuadren sin importar qué pestaña esté activa.
    const estadosVista =
      vista === 'tecnico'
        ? [
            EstadoFuncional.BORRADOR,
            EstadoFuncional.CAPTURADO,
            EstadoFuncional.SINCRONIZADO,
            EstadoFuncional.EN_REVISION,
            EstadoFuncional.RECHAZADO,
            EstadoFuncional.EN_CORRECCION,
            EstadoFuncional.APROBADO,
          ]
        : [
            EstadoFuncional.EN_REVISION,
            EstadoFuncional.RECHAZADO,
            EstadoFuncional.EN_CORRECCION,
            EstadoFuncional.APROBADO,
          ];
    const estadosItems = filtros.estadoFuncional
      ? [filtros.estadoFuncional]
      : estadosVista;

    const contadores = {
      borradores: 0,
      enRevision: 0,
      rechazadas: 0,
      enCorreccion: 0,
      aprobadas: 0,
      pendientesRevision: 0,
    };

    let proyectosVisibles: string[] | null = null;
    if (vista !== 'tecnico') {
      proyectosVisibles =
        await this.alcanceTerritorialService.idsProyectosVisibles(usuario);
      if (proyectosVisibles && !proyectosVisibles.length) {
        return {
          vista,
          contadores,
          items: [],
          total: 0,
          pagina,
          limite,
          hayMas: false,
        };
      }
    }

    // Filtros comunes sobre la tabla de jornadas, sin JOINs.
    const consultaBase = (estados: EstadoFuncional[]) => {
      const qb = this.jornadaRepo
        .createQueryBuilder('j')
        .where('j.requiereRevision = :requiereRevision', {
          requiereRevision: true,
        })
        .andWhere('j.estadoFuncional IN (:...efs)', { efs: estados });
      if (filtros.proyectoId) {
        qb.andWhere('j.proyecto_id = :proyectoId', {
          proyectoId: filtros.proyectoId,
        });
      }
      // Ejecución o línea base; sin filtro se ven las dos (la línea base pasa
      // por la misma revisión pero no cuenta en métricas).
      if (filtros.fase) {
        qb.andWhere('j.fase = :fase', { fase: filtros.fase });
      }
      if (vista === 'tecnico') {
        qb.andWhere(
          '(j.tecnico_responsable_id = :uid OR EXISTS (SELECT 1 FROM jornada_equipo je WHERE je.jornada_id = j.id AND je.usuario_id = :uid))',
          { uid: usuario.id },
        );
      } else if (proyectosVisibles) {
        qb.andWhere('j.proyecto_id IN (:...proyectosVisibles)', {
          proyectosVisibles,
        });
      }
      return qb;
    };

    const [conteos, total, jornadas] = await Promise.all([
      consultaBase(estadosVista)
        .select('j.estadoFuncional', 'estado')
        .addSelect('COUNT(*)', 'cantidad')
        .groupBy('j.estadoFuncional')
        .getRawMany<{ estado: EstadoFuncional; cantidad: string }>(),
      consultaBase(estadosItems).getCount(),
      consultaBase(estadosItems)
        .leftJoinAndSelect('j.proyecto', 'proyecto')
        .leftJoinAndSelect('j.tecnicoResponsable', 'tecnico')
        .leftJoinAndSelect('j.meta', 'meta')
        .leftJoinAndSelect('j.vereda', 'vereda')
        .orderBy('j.creadoEn', 'DESC')
        .addOrderBy('j.id', 'DESC')
        .offset((pagina - 1) * limite)
        .limit(limite)
        .getMany(),
    ]);
    for (const { estado, cantidad } of conteos) {
      const n = Number(cantidad);
      if (estado === EstadoFuncional.BORRADOR) contadores.borradores += n;
      if (estado === EstadoFuncional.EN_REVISION) {
        contadores.enRevision += n;
        contadores.pendientesRevision += n;
      }
      if (estado === EstadoFuncional.RECHAZADO) contadores.rechazadas += n;
      if (estado === EstadoFuncional.EN_CORRECCION)
        contadores.enCorreccion += n;
      if (estado === EstadoFuncional.APROBADO) contadores.aprobadas += n;
    }

    const [indicadores, rechazos] = await Promise.all([
      this.cadena.indicadoresBandeja(
        usuario,
        jornadas,
        this.esAprobador(usuario),
      ),
      jornadas.length
        ? this.rejectionRepo.find({
            where: {
              jornadaId: In(jornadas.map((j) => j.id)),
              status: EstadoRechazo.OPEN,
            },
            relations: { rejectedByUser: true },
            order: { rejectedAt: 'DESC' },
          })
        : Promise.resolve([]),
    ]);

    return {
      vista,
      contadores,
      total,
      pagina,
      limite,
      hayMas: pagina * limite < total,
      items: jornadas.map((j) => ({
        id: j.id,
        fecha: j.fecha,
        nombre: j.nombre,
        tipo: j.tipo,
        fase: j.fase,
        estado: j.estado,
        estadoFuncional: j.estadoFuncional,
        proyecto: j.proyecto
          ? { id: j.proyecto.id, nombre: j.proyecto.nombre }
          : null,
        tecnicoResponsable: j.tecnicoResponsable
          ? {
              id: j.tecnicoResponsable.id,
              nombre: j.tecnicoResponsable.nombreCompleto,
            }
          : null,
        meta: j.meta ? { id: j.meta.id, nombre: j.meta.nombre } : null,
        vereda: j.vereda ? { id: j.vereda.id, nombre: j.vereda.nombre } : null,
        editable: estadoEditable(j.estadoFuncional),
        modo: indicadores.get(j.id)?.modo ?? ModoRevision.LEGACY,
        pasos: indicadores.get(j.id)?.pasos ?? [],
        pasoPendiente: indicadores.get(j.id)?.pasoPendiente ?? null,
        puedeAprobar: indicadores.get(j.id)?.puedeAprobar ?? false,
        puedeRechazar: indicadores.get(j.id)?.puedeRechazar ?? false,
        ...(indicadores.get(j.id)?.sinCandidatos !== undefined
          ? { sinCandidatos: indicadores.get(j.id)?.sinCandidatos }
          : {}),
        rechazosAbiertos: rechazos
          .filter((r) => r.jornadaId === j.id)
          .map((r) => ({
            id: r.id,
            entityType: r.entityType,
            category: r.category,
            reason: r.reason,
            requestedCorrection: r.requestedCorrection,
            rejectedAt: r.rejectedAt,
            rejectedBy: r.rejectedByUser?.nombreCompleto ?? null,
          })),
      })),
    };
  }

  async contadores(usuario: Usuario) {
    // Los contadores no dependen de la página; basta con un item.
    const bandeja = await this.bandeja(usuario, { limite: 1 });
    return bandeja.contadores;
  }

  async rechazosDeJornada(jornadaId: string) {
    return this.rejectionRepo.find({
      where: { jornadaId },
      relations: { rejectedByUser: true },
      order: { rejectedAt: 'DESC' },
    });
  }

  async aprobacionesDeJornada(jornadaId: string) {
    return this.approvalRepo.find({
      where: { jornadaId },
      relations: { approvedByUser: true },
      order: { approvedAt: 'DESC' },
    });
  }

  async reasignarPaso(
    jornadaId: string,
    usuario: Usuario,
    asignacion: { usuarioId?: string; rolId?: string },
  ) {
    return this.dataSource.transaction(async (manager) => {
      const jornada = await this.cadena.bloquearJornada(manager, jornadaId);
      const { paso, anterior } = await this.cadena.reasignar(
        manager,
        jornada,
        usuario,
        asignacion,
      );
      await this.auditoriaService.registrar({
        entityType: EntidadRevisable.JORNADA,
        entityId: jornada.id,
        field: 'pasoPendiente',
        previousValue: anterior,
        newValue: {
          usuarioId: paso.usuarioId,
          rolId: paso.rolId,
          orden: paso.orden,
        },
        reason: 'Reasignación del paso pendiente',
        action: AccionAuditoria.UPDATE,
        user: usuario,
        projectId: jornada.proyecto.id,
        jornadaId: jornada.id,
      });
      return {
        jornadaId,
        pasoId: paso.id,
        orden: paso.orden,
        usuarioId: paso.usuarioId,
        rolId: paso.rolId,
      };
    });
  }

  guardarNiveles(
    proyectoId: string,
    usuario: Usuario,
    niveles: Array<{ orden: number; usuarioId?: string; rolId?: string }>,
  ) {
    return this.cadena.guardarNiveles(proyectoId, usuario, niveles);
  }

  listarNiveles(proyectoId: string) {
    return this.cadena.listarNiveles(proyectoId);
  }

  /** Marca el paso y saca la jornada de revisión bajo el mismo bloqueo. */
  private async rechazarPasoDeCadena(
    jornadaId: string,
    usuario: Usuario,
  ): Promise<number | null> {
    return this.dataSource.transaction(async (manager) => {
      const jornada = await this.cadena.bloquearJornada(manager, jornadaId);
      if (jornada.estadoFuncional !== EstadoFuncional.EN_REVISION) return null;
      if (
        (await this.cadena.modo(manager, jornada.id)) !== ModoRevision.NIVELES
      ) {
        return null;
      }
      const paso = await this.cadena.bloquearPasoPendiente(manager, jornada.id);
      await this.cadena.exigirCandidato(manager, jornada, paso, usuario);
      await this.cadena.marcarPaso(
        manager,
        paso,
        EstadoPasoRevision.RECHAZADO,
        usuario.id,
        jornada.revisionContenido || 1,
      );
      jornada.estadoFuncional = EstadoFuncional.EN_CORRECCION;
      await manager.save(Jornada, jornada);
      return paso.orden;
    });
  }

  private async cargarJornada(jornadaId: string): Promise<Jornada> {
    const jornada = await this.jornadaRepo.findOne({
      where: { id: jornadaId },
      relations: {
        proyecto: true,
        tecnicoResponsable: true,
        equipo: true,
        meta: true,
      },
    });
    if (!jornada) {
      throw new NotFoundException(`Jornada ${jornadaId} no encontrada`);
    }
    return jornada;
  }

  private bloquearAutoAprobacion(jornada: Jornada, usuario: Usuario) {
    if (
      this.esCampo(usuario) ||
      (jornada.tecnicoResponsable?.id === usuario.id &&
        !usuarioTieneAccesoTotal(usuario) &&
        !this.nombresRol(usuario).includes(
          RolSistema.COORDINADOR_DEPARTAMENTAL,
        ) &&
        !this.nombresRol(usuario).includes(RolSistema.ADMINISTRADOR))
    ) {
      // Técnico puro no aprueba; coordinador zona sí puede revisar ajenos
      if (this.esCampo(usuario)) {
        throw new ForbiddenException('El técnico no puede autoaprobarse');
      }
      if (
        jornada.tecnicoResponsable?.id === usuario.id &&
        nivelAccesoUsuario(usuario) === NivelAccesoRol.PROYECTOS_ASIGNADOS
      ) {
        throw new ForbiddenException(
          'No puede aprobar una jornada de la que es técnico responsable',
        );
      }
      if (
        jornada.tecnicoResponsable?.id === usuario.id &&
        this.nombresRol(usuario).includes(RolSistema.COORDINADOR_ZONA) &&
        !this.nombresRol(usuario).includes(RolSistema.COORDINADOR_DEPARTAMENTAL)
      ) {
        throw new ForbiddenException(
          'No puede aprobar una jornada de la que es técnico responsable',
        );
      }
    }
  }
}
