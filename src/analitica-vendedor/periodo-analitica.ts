/**
 * Periodos y variaciones de la analítica del
 * vendedor.
 *
 * `fecha_evento` se guarda en UTC. Los días se
 * cuentan en la zona horaria de Lima para que
 * "hoy" y "últimos 7 días" coincidan con el
 * calendario del comerciante.
 */
export const ZONA_HORARIA_ANALITICA = 'America/Lima';

export interface PeriodoAnalitica {
  dias: number;
  zonaHoraria: string;
  /** Primer día del periodo actual (YYYY-MM-DD, hora local). */
  desde: string;
  /** Último día del periodo actual, inclusive (hoy). */
  hasta: string;
  /** Primer día del periodo anterior de igual duración. */
  anteriorDesde: string;
  /** Último día del periodo anterior, inclusive. */
  anteriorHasta: string;
}

/** Fecha local YYYY-MM-DD de un instante en la zona dada. */
export function fechaLocal(
  instante: Date,
  zonaHoraria: string = ZONA_HORARIA_ANALITICA,
): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zonaHoraria,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instante);
}

/** Suma días a una fecha de calendario YYYY-MM-DD. */
export function sumarDias(fecha: string, dias: number): string {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const resultado = new Date(Date.UTC(anio, mes - 1, dia + dias));

  return resultado.toISOString().slice(0, 10);
}

/**
 * Periodo actual: los últimos `dias` días de
 * calendario incluyendo hoy. Periodo anterior:
 * los `dias` días inmediatamente previos.
 */
export function calcularPeriodo(
  dias: number,
  ahora: Date,
  zonaHoraria: string = ZONA_HORARIA_ANALITICA,
): PeriodoAnalitica {
  const hasta = fechaLocal(ahora, zonaHoraria);
  const desde = sumarDias(hasta, -(dias - 1));

  return {
    dias,
    zonaHoraria,
    desde,
    hasta,
    anteriorDesde: sumarDias(desde, -dias),
    anteriorHasta: sumarDias(desde, -1),
  };
}

export interface ComparacionMetrica {
  actual: number;
  anterior: number;
  /**
   * Variación porcentual con un decimal.
   * `null` cuando el periodo anterior vale 0 y
   * el actual no: no hay base comparable.
   */
  variacionPorcentual: number | null;
  /** `false` cuando no hay base comparable. */
  comparable: boolean;
}

/**
 * variación = (actual − anterior) / anterior × 100
 *  - anterior > 0: se calcula normalmente.
 *  - ambos 0: 0.
 *  - anterior 0 y actual > 0: null (sin base).
 */
export function compararMetrica(
  actual: number,
  anterior: number,
): ComparacionMetrica {
  if (anterior > 0) {
    return {
      actual,
      anterior,
      variacionPorcentual:
        Math.round(((actual - anterior) / anterior) * 1000) / 10,
      comparable: true,
    };
  }

  if (actual === 0) {
    return {
      actual,
      anterior,
      variacionPorcentual: 0,
      comparable: true,
    };
  }

  return {
    actual,
    anterior,
    variacionPorcentual: null,
    comparable: false,
  };
}
