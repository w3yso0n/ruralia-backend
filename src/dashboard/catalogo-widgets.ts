import {
  TamanoWidgetDashboard,
  TipoWidgetDashboard,
} from './entities/widget-dashboard.entity';

export interface DefinicionWidget {
  clave: string;
  titulo: string;
  descripcion: string;
  tipo: TipoWidgetDashboard;
  /** null = disponible para cualquier usuario con dashboard.ver */
  permisoRequerido: string | null;
  tamanosPermitidos: TamanoWidgetDashboard[];
  tamanoPorDefecto: TamanoWidgetDashboard;
  orden: number;
}

const T = TamanoWidgetDashboard;

/**
 * Catálogo de widgets de la etapa 1: envuelve el dashboard actual (fijo) en
 * piezas independientes y reordenables. No agrega KPIs nuevos.
 */
export const CATALOGO_WIDGETS: DefinicionWidget[] = [
  // Métricas (diciembre 2026): jornadas por estado del periodo, líneas
  // productivas, tendencia y metas en riesgo. Van primero en el layout.
  {
    clave: 'kpi.jornadas_realizadas',
    titulo: 'Jornadas realizadas',
    descripcion:
      'Jornadas del periodo con trabajo de campo, contra el periodo anterior',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 1,
  },
  {
    clave: 'kpi.jornadas_aprobadas',
    titulo: 'Jornadas aprobadas',
    descripcion: 'Aprobadas en el periodo: ya cuentan para las metas',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 2,
  },
  {
    clave: 'kpi.jornadas_en_revision',
    titulo: 'Jornadas en revisión',
    descripcion: 'Enviadas y esperando aprobación',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 3,
  },
  {
    clave: 'kpi.jornadas_devueltas',
    titulo: 'Jornadas devueltas',
    descripcion: 'Rechazadas en revisión y pendientes de corregir',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 4,
  },
  {
    clave: 'grafica.jornadas_estado',
    titulo: 'Jornadas por estado',
    descripcion:
      'Una barra por proyecto (o por subactividad) con sus jornadas por estado',
    tipo: TipoWidgetDashboard.GRAFICA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.GRANDE,
    orden: 5,
  },
  {
    clave: 'grafica.lineas_productivas',
    titulo: 'Jornadas por línea productiva',
    descripcion: 'Aguacate, plátano, yuca... del periodo',
    tipo: TipoWidgetDashboard.GRAFICA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.MEDIANO,
    orden: 6,
  },
  {
    clave: 'lista.metas_riesgo',
    titulo: 'Metas en riesgo y proyección',
    descripcion: 'Metas por debajo del ritmo y en qué mes se cumplirían',
    tipo: TipoWidgetDashboard.LISTA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 7,
  },
  {
    clave: 'grafica.tendencia',
    titulo: 'Tendencia: debería llevar contra lleva',
    descripcion: 'Acumulado por mes según el Plan contra lo aprobado',
    tipo: TipoWidgetDashboard.GRAFICA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 8,
  },
  {
    clave: 'mapa.jornadas',
    titulo: 'Mapa de jornadas',
    descripcion:
      'Dónde se hicieron las jornadas del periodo, con color según su estado',
    tipo: TipoWidgetDashboard.MAPA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 9,
  },
  {
    clave: 'kpi.proyectos_activos',
    titulo: 'Proyectos activos',
    descripcion: 'Proyectos en ejecución actualmente',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 10,
  },
  {
    clave: 'kpi.total_proyectos',
    titulo: 'Total de proyectos',
    descripcion: 'Todos los estados',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 20,
  },
  {
    clave: 'kpi.jornadas_registradas',
    titulo: 'Jornadas de campo',
    descripcion: 'Actividades registradas',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 30,
  },
  {
    clave: 'kpi.agentes_en_campo',
    titulo: 'Agentes en campo',
    descripcion: 'Técnicos con jornadas registradas',
    tipo: TipoWidgetDashboard.KPI,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.PEQUENO, T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.PEQUENO,
    orden: 40,
  },
  {
    clave: 'medidor.cumplimiento_operativo',
    titulo: 'Cumplimiento operativo',
    descripcion:
      'Avance del plan, cobertura territorial, evidencia y jornadas del mes',
    tipo: TipoWidgetDashboard.MEDIDOR,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 50,
  },
  {
    clave: 'lista.agentes_eficientes',
    titulo: 'Agentes de campo más eficientes',
    descripcion: 'Top del mes por índice de eficiencia',
    tipo: TipoWidgetDashboard.LISTA,
    permisoRequerido: 'evaluaciones.ver',
    tamanosPermitidos: [T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 90,
  },
  {
    clave: 'grafica.actividad_mensual',
    titulo: 'Actividad mensual',
    descripcion: 'Jornadas, envíos de formulario y beneficiarios atendidos',
    tipo: TipoWidgetDashboard.GRAFICA,
    permisoRequerido: 'dashboard.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.MEDIANO,
    orden: 100,
  },
  {
    clave: 'grafica.progreso_proyectos',
    titulo: 'Progreso por proyecto',
    descripcion: 'Avance del plan y beneficiarios vinculados',
    tipo: TipoWidgetDashboard.GRAFICA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.MEDIANO,
    orden: 110,
  },
  {
    clave: 'mapa.cobertura_veredas',
    titulo: 'Mapa de cobertura territorial',
    descripcion: 'Veredas con proyectos activos e inactivos',
    tipo: TipoWidgetDashboard.MAPA,
    permisoRequerido: 'territorios.ver',
    tamanosPermitidos: [T.COMPLETO],
    tamanoPorDefecto: T.COMPLETO,
    orden: 120,
  },
  {
    clave: 'tabla.proyectos_recientes',
    titulo: 'Proyectos activos recientes',
    descripcion: 'Últimos proyectos en ejecución',
    tipo: TipoWidgetDashboard.TABLA,
    permisoRequerido: 'proyectos.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.MEDIANO,
    orden: 130,
  },
  {
    clave: 'tabla.jornadas_recientes',
    titulo: 'Jornadas recientes',
    descripcion: 'Actividad de campo registrada por técnicos',
    tipo: TipoWidgetDashboard.TABLA,
    permisoRequerido: 'jornadas.ver',
    tamanosPermitidos: [T.MEDIANO, T.GRANDE, T.COMPLETO],
    tamanoPorDefecto: T.MEDIANO,
    orden: 140,
  },
];

/**
 * Widgets que las métricas nuevas reemplazan: siguen en el catálogo para quien
 * los quiera, pero ya no entran en el layout de fábrica (el cliente no
 * entendía "avance de plan", "cobertura" ni el índice de eficiencia).
 */
const FUERA_DEL_LAYOUT_POR_DEFECTO = new Set([
  'kpi.jornadas_registradas',
  'medidor.cumplimiento_operativo',
  'lista.agentes_eficientes',
  'grafica.actividad_mensual',
  // Reemplazado por el mapa de jornadas (puntos reales, no centro por vereda).
  'mapa.cobertura_veredas',
]);

/** Layout de fábrica, usado cuando no hay plantilla de rol ni preferencia propia. */
export const LAYOUT_POR_DEFECTO: {
  clave: string;
  tamano: TamanoWidgetDashboard;
}[] = CATALOGO_WIDGETS.filter((w) => !FUERA_DEL_LAYOUT_POR_DEFECTO.has(w.clave))
  .sort((a, b) => a.orden - b.orden)
  .map((w) => ({ clave: w.clave, tamano: w.tamanoPorDefecto }));
