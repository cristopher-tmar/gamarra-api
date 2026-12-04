import type {
  Confianza,
  ConteoDiario,
  MetricasError,
  NivelInteres,
  Prioridad,
  Recomendacion,
  RiesgoStock,
  Suficiencia,
  Tendencia,
} from '../modelo-prediccion';

/**
 * Contratos de la proyección del vendedor.
 *
 * Son ESTIMACIONES del interés de los próximos
 * días a partir del historial real de eventos.
 * No son ventas ni certezas.
 */

export interface PeriodoPrediccion {
  /** Instante en que se calculó (ISO 8601, UTC). */
  generadoEn: string;
  zonaHoraria: string;
  /** Días completos usados como historial (hasta ayer). */
  historial: { desde: string; hasta: string; dias: number };
  /** Días pronosticados (desde hoy). */
  horizonte: { desde: string; hasta: string; dias: number };
}

export interface DescripcionMetodo {
  nombre: string;
  variable: string;
  pesos: Record<keyof ConteoDiario, number>;
  /** Holt amortiguado: nivel (α), tendencia (β) y amortiguación (φ). */
  parametros: { alfa: number; beta: number; phi: number };
  umbrales: Record<string, number>;
  limitaciones: string[];
}

export interface EvaluacionModelo {
  /** `false` si ningún producto tiene historial para validar. */
  disponible: boolean;
  motivo: string | null;
  productosEvaluados: number;
  diasValidacion: number;
  /** Error del modelo en los días de validación. */
  modelo: MetricasError | null;
  /** Error de la línea base (media de los 7 días previos). */
  lineaBase: MetricasError | null;
}

export interface RecomendacionConPeriodo extends Recomendacion {
  periodo: { desde: string; hasta: string; dias: number };
  horizonteDias: number;
}

export interface PrediccionProducto {
  productoId: number;
  codigo: string;
  nombre: string;
  categoria: string;
  imagenPrincipal: { id: number; url: string } | null;
  tienda: { id: number; codigo: string; nombre: string };
  stock: number;
  estado: boolean;
  /** Datos observados (históricos) del producto. */
  historial: {
    desde: string;
    hasta: string;
    diasObservados: number;
    diasConActividad: number;
    /** Días con actividad / días observados (0 a 1). */
    continuidad: number;
    totales: ConteoDiario;
    interesTotal: number;
    /** Interés de los últimos 7 días completos. */
    interesReciente: number;
    /** Eventos marcados como datos de prueba (`metadata.datoDePrueba`). */
    eventosDePrueba: number;
  };
  suficiencia: { estado: Suficiencia; motivo: string | null };
  tendencia: {
    clasificacion: Tendencia;
    cambioSemanal: number | null;
    cambioSemanalPorcentual: number | null;
    diasUsados: number;
  };
  /** `null` cuando no hay datos suficientes. */
  pronostico: {
    interesPronosticado: number;
    nivel: NivelInteres;
    /** Frente al interés de los últimos 7 días; `null` sin base. */
    variacionPorcentual: number | null;
    comparable: boolean;
    usaPatronSemanal: boolean;
  } | null;
  confianza: Confianza | null;
  /** Error retrospectivo del producto (28 días o más de historial). */
  validacion: MetricasError | null;
  riesgoStock: RiesgoStock & { limitacion: string };
  recomendaciones: RecomendacionConPeriodo[];
}

export interface PrediccionesVendedor {
  periodo: PeriodoPrediccion;
  metodo: DescripcionMetodo;
  evaluacion: EvaluacionModelo;
  resumen: {
    productos: number;
    porTendencia: Partial<Record<Tendencia, number>>;
    porConfianza: Partial<Record<Confianza | 'SIN_PRONOSTICO', number>>;
    porRiesgoStock: Partial<Record<RiesgoStock['tipo'], number>>;
  };
  pagina: number;
  limite: number;
  total: number;
  totalPaginas: number;
  productos: PrediccionProducto[];
}

export interface PrediccionProductoDetalle {
  periodo: PeriodoPrediccion;
  metodo: DescripcionMetodo;
  producto: PrediccionProducto;
  /** Interés y eventos por día del historial (observado). */
  serieHistorica: (ConteoDiario & { fecha: string; interes: number })[];
  /** Interés estimado por día del horizonte; vacío sin datos suficientes. */
  pronosticoDiario: { fecha: string; interes: number }[];
}

export interface RecomendacionProducto extends RecomendacionConPeriodo {
  producto: {
    productoId: number;
    codigo: string;
    nombre: string;
    imagenPrincipal: { id: number; url: string } | null;
    stock: number;
    tendencia: Tendencia;
    confianza: Confianza | null;
  };
}

export interface RecomendacionesVendedor {
  periodo: PeriodoPrediccion;
  total: number;
  porPrioridad: Record<Prioridad, number>;
  recomendaciones: RecomendacionProducto[];
}
