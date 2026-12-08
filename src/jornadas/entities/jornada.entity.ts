import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Meta } from '../../actividades/entities/meta.entity';
import { Beneficiario } from '../../beneficiarios/entities/beneficiario.entity';
import { Asociacion } from '../../asociaciones/entities/asociacion.entity';
import { Geocerca } from '../../proyectos/entities/geocerca.entity';
import { Proyecto } from '../../proyectos/entities/proyecto.entity';
import { Municipio } from '../../territorios/entities/municipio.entity';
import { Vereda } from '../../territorios/entities/vereda.entity';
import { Usuario } from '../../usuarios/entities/usuario.entity';
import { EstadoFuncional } from '../../common/workflow/estado-funcional.enum';
import { EstadoJornada } from '../enums/estado-jornada.enum';
import { TipoJornada } from '../enums/tipo-jornada.enum';
import { PlantillaFormulario } from '../../formularios/entities/plantilla-formulario.entity';
import { FaseFormulario } from '../../formularios/enums/fase-formulario.enum';
import { JornadaActividad } from './jornada-actividad.entity';
import { JornadaAsistente } from './jornada-asistente.entity';

@Entity('jornadas')
@Index('IDX_jornadas_proyecto_fecha', ['proyecto', 'fecha'])
@Index('IDX_jornadas_meta_id', ['meta'])
@Index('IDX_jornadas_tecnico_responsable_id', ['tecnicoResponsable'])
@Index('IDX_jornadas_proyecto_fase', ['proyecto', 'fase'])
@Unique('UQ_jornada_dispositivo_id_local', ['dispositivoId', 'idLocal'])
export class Jornada {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * Fecha con la que la jornada cuenta en métricas, filtros, reportes y
   * evaluaciones. Normalmente es la programada; un administrador puede
   * cambiarla para reportarla en otro periodo (ver fechaOriginal).
   */
  @Column({ type: 'date' })
  fecha: Date;

  /** Fecha que tenía antes del primer cambio hecho por un administrador. */
  @Column({ name: 'fecha_original', type: 'date', nullable: true })
  fechaOriginal: Date | null;

  @Column({ name: 'fecha_cambiada_en', type: 'timestamptz', nullable: true })
  fechaCambiadaEn: Date | null;

  @Column({ name: 'fecha_cambiada_por_id', type: 'uuid', nullable: true })
  fechaCambiadaPorId: string | null;

  /** Snapshot del nombre de quien cambió la fecha. */
  @Column({
    name: 'fecha_cambiada_por_nombre',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  fechaCambiadaPorNombre: string | null;

  @Column({ name: 'motivo_cambio_fecha', type: 'text', nullable: true })
  motivoCambioFecha: string | null;

  @Column({
    type: 'enum',
    enum: EstadoJornada,
    default: EstadoJornada.PLANIFICADA,
  })
  estado: EstadoJornada;

  /** Estado de revisión/aprobación (RF-19). Independiente de `estado` de ejecución. */
  @Column({
    name: 'estado_funcional',
    type: 'enum',
    enum: EstadoFuncional,
    default: EstadoFuncional.BORRADOR,
  })
  estadoFuncional: EstadoFuncional;

  /**
   * Si es true, la jornada debe pasar por bandeja de revisión antes de contar
   * al avance de la meta. Si es false, el técnico la sube al proyecto y cuenta
   * al quedar APROBADA sin paso de supervisor.
   */
  @Column({ name: 'requiere_revision', type: 'boolean', default: true })
  requiereRevision: boolean;

  /**
   * Sube cada vez que el técnico envía o reenvía contenido.
   * Los pasos guardan este número; no un solo document_version_id.
   */
  @Column({ name: 'revision_contenido', type: 'int', default: 0 })
  revisionContenido: number;

  @Column({
    type: 'enum',
    enum: TipoJornada,
    default: TipoJornada.INDIVIDUAL,
  })
  tipo: TipoJornada;

  /**
   * Copia de la fase del formulario al crear la jornada. Las jornadas de
   * LINEA_BASE no tienen meta ni subactividad y se excluyen de toda métrica,
   * avance, Gantt, evaluación, reporte y expediente: filtrar siempre con
   * `soloEjecucion` (utils/fase-jornada.ts).
   */
  @Column({
    type: 'varchar',
    length: 20,
    default: FaseFormulario.EJECUCION,
  })
  fase: FaseFormulario;

  /** Nombre de identificación opcional para distinguir jornadas en listados. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  nombre: string | null;

  @Column({ type: 'text', nullable: true })
  observaciones: string;

  @Column({
    name: 'cantidad_ejecutada',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  cantidadEjecutada: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 7, nullable: true })
  latitud: number;

  @Column({ type: 'decimal', precision: 10, scale: 7, nullable: true })
  longitud: number;

  @CreateDateColumn({ name: 'creado_en' })
  creadoEn: Date;

  @Column({ name: 'es_offline', default: false })
  esOffline: boolean;

  @Column({ name: 'sincronizado_en', type: 'timestamptz', nullable: true })
  sincronizadoEn: Date;

  @Column({ name: 'id_local', nullable: true })
  idLocal: string;

  @Column({ name: 'dispositivo_id', nullable: true })
  dispositivoId: string;

  @ManyToOne(() => Proyecto, { nullable: false })
  @JoinColumn({ name: 'proyecto_id' })
  proyecto: Proyecto;

  @ManyToOne(() => Meta, { nullable: true })
  @JoinColumn({ name: 'meta_id' })
  meta: Meta | null;

  /**
   * Plantilla concreta a usar en esta jornada. Si es null, se usa el
   * formulario individual/grupal asignado al proceso de la meta.
   */
  @ManyToOne(() => PlantillaFormulario, { nullable: true })
  @JoinColumn({ name: 'plantilla_formulario_id' })
  plantillaFormulario: PlantillaFormulario | null;

  @OneToMany(() => JornadaActividad, (ja) => ja.jornada, { cascade: true })
  jornadaActividades: JornadaActividad[];

  @OneToMany(() => JornadaAsistente, (asistente) => asistente.jornada, {
    cascade: true,
  })
  asistentes: JornadaAsistente[];

  @ManyToOne(() => Vereda, { nullable: true })
  @JoinColumn({ name: 'vereda_id' })
  vereda: Vereda | null;

  /** Municipio del proyecto. Puede ir solo o junto con una vereda. */
  @ManyToOne(() => Municipio, { nullable: true })
  @JoinColumn({ name: 'municipio_id' })
  municipio: Municipio | null;

  /** Zona trazada del proyecto. Excluyente con municipio y vereda. */
  @ManyToOne(() => Geocerca, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'geocerca_id' })
  geocerca: Geocerca | null;

  @ManyToOne(() => Usuario, { nullable: false })
  @JoinColumn({ name: 'tecnico_responsable_id' })
  tecnicoResponsable: Usuario;

  /** Snapshot del nombre del técnico al crear la jornada. */
  @Column({ name: 'tecnico_responsable_nombre' })
  tecnicoResponsableNombre: string;

  /**
   * Vincula jornadas creadas juntas para varios agentes.
   * Cada fila sigue siendo independiente (respuestas/avance);
   * editar/cancelar datos compartidos aplica a todo el grupo.
   */
  @Index('IDX_jornadas_grupo_jornada_id')
  @Column({ name: 'grupo_jornada_id', type: 'uuid', nullable: true })
  grupoJornadaId: string | null;

  @ManyToMany(() => Beneficiario)
  @JoinTable({
    name: 'jornada_beneficiarios',
    joinColumn: { name: 'jornada_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'beneficiario_id', referencedColumnName: 'id' },
  })
  beneficiarios: Beneficiario[];

  @ManyToMany(() => Asociacion)
  @JoinTable({
    name: 'jornada_asociaciones',
    joinColumn: { name: 'jornada_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'asociacion_id', referencedColumnName: 'id' },
  })
  asociaciones: Asociacion[];

  @ManyToMany(() => Usuario)
  @JoinTable({
    name: 'jornada_equipo',
    joinColumn: { name: 'jornada_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'usuario_id', referencedColumnName: 'id' },
  })
  equipo: Usuario[];
}
