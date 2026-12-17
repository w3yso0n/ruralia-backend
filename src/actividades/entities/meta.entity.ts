import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Proceso } from './proceso.entity';
import { MetaPeriodo } from './meta-periodo.entity';

@Entity('metas')
@Index('IDX_metas_proceso_id', ['proceso'])
export class Meta {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nombre: string;

  @Column({ name: 'unidad_medida' })
  unidadMedida: string;

  @Column({
    name: 'cantidad_total',
    type: 'decimal',
    precision: 12,
    scale: 2,
  })
  cantidadTotal: number;

  /**
   * Solo para el informe mensual: lo ejecutado antes de usar la plataforma.
   * No entra en el avance del Plan, las cuotas ni las métricas.
   */
  @Column({
    name: 'acumulado_anterior',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  acumuladoAnterior: number | null;

  /** Solo para el informe mensual: total del convenio. Vacío = cantidadTotal. */
  @Column({
    name: 'total_convenio',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  totalConvenio: number | null;

  @Column({ default: 0 })
  orden: number;

  @Column({ name: 'esta_activo', default: true })
  estaActivo: boolean;

  @ManyToOne(() => Proceso, (proceso) => proceso.metas, { nullable: false })
  @JoinColumn({ name: 'proceso_id' })
  proceso: Proceso;

  @OneToMany(() => MetaPeriodo, (periodo) => periodo.meta)
  periodos: MetaPeriodo[];
}
