/**
 * Ritmo de una cuota: cuánto debería llevar la persona hoy para cumplirla a
 * tiempo y en qué estado está. Reemplaza al "índice de eficiencia" como
 * lectura principal, porque un número de 0 a 100 no decía si iba bien o mal.
 */

export type EstadoCuota =
  /** Llegó a la cantidad asignada. */
  | 'CUMPLIDA'
  /** El periodo sigue abierto y lleva al menos lo esperado a la fecha. */
  | 'AL_DIA'
  /** El periodo sigue abierto y lleva menos de lo esperado a la fecha. */
  | 'ATRASADA'
  /** El periodo terminó sin llegar a la cantidad asignada. */
  | 'INCUMPLIDA'
  /** El periodo terminó sin ninguna ejecución. */
  | 'SIN_EJECUCION'
  /** Cuota total de un proyecto sin fechas: no hay ritmo con qué comparar. */
  | 'EN_CURSO';

/** Zona de los proyectos: el "hoy" del servidor (UTC) se corre de día por la noche. */
const ZONA_PROYECTOS = 'America/Bogota';

export function hoyIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: ZONA_PROYECTOS });
}

/** Columna `date` de TypeORM: puede llegar como texto o como Date. */
export function fechaIso(
  valor: Date | string | null | undefined,
): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor.slice(0, 10);
  return Number.isNaN(valor.getTime())
    ? null
    : valor.toISOString().slice(0, 10);
}

function diaUtc(iso: string): number {
  const [a, m, d] = iso.split('-').map(Number);
  return Date.UTC(a, m - 1, d) / 86_400_000;
}

/**
 * @param desde Primer día del periodo de la cuota (mes o vigencia del proyecto).
 * @param hasta Último día del periodo.
 * @param corte Día al que se evalúa (fin del mes consultado o hoy, el menor).
 */
export function evaluarRitmoCuota(params: {
  cantidad: number;
  ejecutado: number;
  desde: string | null;
  hasta: string | null;
  corte: string;
  hoy?: string;
}): { esperadoAlCorte: number | null; estado: EstadoCuota } {
  const { cantidad, ejecutado, desde, hasta, corte } = params;
  const hoy = params.hoy ?? hoyIso();

  if (cantidad > 0 && ejecutado >= cantidad) {
    return { esperadoAlCorte: cantidad, estado: 'CUMPLIDA' };
  }
  if (!desde || !hasta || diaUtc(hasta) < diaUtc(desde)) {
    return { esperadoAlCorte: null, estado: 'EN_CURSO' };
  }

  const cerrado = diaUtc(hoy) > diaUtc(hasta);
  if (cerrado) {
    return {
      esperadoAlCorte: cantidad,
      estado: ejecutado <= 0 ? 'SIN_EJECUCION' : 'INCUMPLIDA',
    };
  }

  const totalDias = diaUtc(hasta) - diaUtc(desde) + 1;
  const transcurridos = Math.min(
    Math.max(diaUtc(corte) - diaUtc(desde) + 1, 0),
    totalDias,
  );
  // Redondeado hacia abajo: no se le exige una jornada que aún no le toca.
  const esperadoAlCorte = Math.floor((cantidad * transcurridos) / totalDias);
  return {
    esperadoAlCorte,
    estado: ejecutado >= esperadoAlCorte ? 'AL_DIA' : 'ATRASADA',
  };
}

/** Etiqueta para PDF y textos. */
export const ETIQUETA_ESTADO_CUOTA: Record<EstadoCuota, string> = {
  CUMPLIDA: 'Cumplida',
  AL_DIA: 'Al día',
  ATRASADA: 'Atrasada',
  INCUMPLIDA: 'Incumplida',
  SIN_EJECUCION: 'Sin ejecución',
  EN_CURSO: 'En curso',
};

/**
 * Reparte una cantidad en enteros entre n personas: 10 entre 3 queda 4, 3 y 3.
 * Los primeros reciben la unidad de más.
 */
export function repartirEnEnteros(total: number, n: number): number[] {
  if (n <= 0) return [];
  const entero = Math.max(Math.round(total), 0);
  const base = Math.floor(entero / n);
  const sobrante = entero - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < sobrante ? 1 : 0));
}
