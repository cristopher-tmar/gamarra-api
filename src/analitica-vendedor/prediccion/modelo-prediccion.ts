import { PESOS_EVENTO_COMPORTAMIENTO } from '../../shared/popularidad/pesos-evento-comportamiento';

/*
 * Modelo predictivo del vendedor (MVP).
 *
 * Funciones puras y deterministas: dadas las
 * mismas series devuelven siempre el mismo
 * resultado. No usan datos posteriores al último
 * día completo de historial (ayer).
 *
 * 1. Interés diario de un producto:
 *      interés = max(0, Σ peso(tipo) × eventos(tipo))
 *    con los pesos compartidos del proyecto
 *    (PESOS_EVENTO_COMPORTAMIENTO), los mismos que
 *    ordenan el catálogo y el resumen del
 *    administrador:
 *      vista 1 · selección desde búsqueda 3 ·
 *      favorito agregado 4 · contacto 6 ·
 *      favorito eliminado −2.
 *    Un favorito agregado y luego eliminado deja
 *    +2 (hubo interés, pero menor). El piso en 0
 *    evita interés negativo en un día.
 *
 * 2. Pronóstico (horizonte 7 días): suavizamiento
 *    exponencial con tendencia amortiguada (Holt
 *    amortiguado; α = 0,5, β = 0,3, φ = 0,9) sobre
 *    bloques de 7 días que terminan ayer. Como el
 *    horizonte es una semana, el pronóstico es el
 *    siguiente bloque. Trabajar por semanas absorbe
 *    el patrón por día de la semana y evita que un
 *    pico de un solo día mueva todo el pronóstico.
 *    Con 56 días o más, el desglose diario usa
 *    factores por día de la semana (el total
 *    semanal no cambia).
 *    Elección: se compararon 5 métodos estándar con
 *    parámetros fijos (SES diario α 0,2/0,3, Holt
 *    diario, media de 7 días y Holt semanal) en
 *    series de prueba; Holt semanal tuvo el menor
 *    error y pronósticos coherentes con la
 *    tendencia. Debe revalidarse con datos reales
 *    (ver la evaluación retrospectiva).
 *
 * 3. Tendencia: pendiente por mínimos cuadrados de
 *    los últimos 28 días (o menos si no hay). Se
 *    expresa como cambio semanal relativo al nivel
 *    medio. Umbral: ±15 % por semana y al menos 1
 *    punto de interés por semana.
 *
 * 4. Evaluación retrospectiva: con 28 días o más se
 *    separan los últimos 7 días como validación, se
 *    pronostican solo con los días anteriores y se
 *    calculan MAE y WAPE (no MAPE: hay muchos ceros).
 */

export const ALFA_NIVEL = 0.5;
export const BETA_TENDENCIA = 0.3;
export const PHI_AMORTIGUACION = 0.9;
export const DIAS_MINIMOS = 7;
export const DIAS_ACTIVOS_MINIMOS = 3;
export const DIAS_HISTORIAL_COMPLETO = 28;
export const DIAS_PATRON_SEMANAL = 56;
export const DIAS_VALIDACION = 7;
export const VENTANA_TENDENCIA = 28;
export const UMBRAL_TENDENCIA_RELATIVO = 0.15;
export const UMBRAL_TENDENCIA_ABSOLUTO = 1;
/** Mismos cortes que la tendencia del resumen del administrador. */
export const INTERES_ALTO = 15;
export const INTERES_MEDIO = 6;
/** Mismo umbral que "stock bajo" en la app del vendedor. */
export const STOCK_BAJO = 5;
export const STOCK_ALTO = 20;
/** Vistas mínimas para evaluar si el producto convierte interés. */
export const VISTAS_SIN_CONVERSION = 20;
/** Vistas por debajo de las cuales se sugiere más visibilidad. */
export const VISTAS_BAJA_VISIBILIDAD = 5;
export const DIAS_BAJA_VISIBILIDAD = 14;

export const PESOS_INTERES = {
  vistas: PESOS_EVENTO_COMPORTAMIENTO.PRODUCTO_VISTO,
  favoritos: PESOS_EVENTO_COMPORTAMIENTO.FAVORITO_AGREGADO,
  favoritosEliminados: PESOS_EVENTO_COMPORTAMIENTO.FAVORITO_ELIMINADO,
  contactos: PESOS_EVENTO_COMPORTAMIENTO.CONTACTO_WHATSAPP,
  seleccionesBusqueda: PESOS_EVENTO_COMPORTAMIENTO.RESULTADO_SELECCIONADO,
} as const;

export interface ConteoDiario {
  vistas: number;
  favoritos: number;
  favoritosEliminados: number;
  contactos: number;
  seleccionesBusqueda: number;
}

export type Suficiencia = 'DATOS_INSUFICIENTES' | 'BASICA' | 'COMPLETA';
export type Tendencia =
  'CRECIENTE' | 'ESTABLE' | 'DECRECIENTE' | 'DATOS_INSUFICIENTES';
export type Confianza = 'BAJA' | 'MEDIA' | 'ALTA';
export type NivelInteres = 'ALTO' | 'MEDIO' | 'BAJO';
export type TipoRiesgoStock =
  | 'SIN_STOCK_CON_INTERES'
  | 'INTERES_ALTO_STOCK_BAJO'
  | 'CRECIENTE_STOCK_BAJO'
  | 'STOCK_ALTO_INTERES_DECRECIENTE'
  | 'DATOS_INSUFICIENTES'
  | 'SIN_RIESGO_DETECTADO';
export type Prioridad = 'ALTA' | 'MEDIA' | 'BAJA';
export type TipoRecomendacion =
  | 'CONSIDERAR_REPOSICION'
  | 'REVISAR_STOCK'
  | 'MANTENER_DISPONIBILIDAD'
  | 'AUMENTAR_VISIBILIDAD'
  | 'REVISAR_FOTOGRAFIA_O_DESCRIPCION'
  | 'OBSERVAR'
  | 'DATOS_INSUFICIENTES';

/** Redondeo a un decimal que nunca devuelve NaN ni Infinity. */
export function redondear(valor: number, decimales = 1): number {
  if (!Number.isFinite(valor)) {
    return 0;
  }

  const factor = 10 ** decimales;
  const resultado = Math.round(valor * factor) / factor;

  return Object.is(resultado, -0) ? 0 : resultado;
}

export function interesDiario(conteo: ConteoDiario): number {
  const total =
    conteo.vistas * PESOS_INTERES.vistas +
    conteo.favoritos * PESOS_INTERES.favoritos +
    conteo.favoritosEliminados * PESOS_INTERES.favoritosEliminados +
    conteo.contactos * PESOS_INTERES.contactos +
    conteo.seleccionesBusqueda * PESOS_INTERES.seleccionesBusqueda;

  return Math.max(0, total);
}

/**
 * Totales de bloques de 7 días que terminan en el
 * último día de la serie. Los días sobrantes más
 * antiguos (menos de 7) se descartan.
 */
export function bloquesSemanales(serie: readonly number[]): number[] {
  const bloques: number[] = [];

  for (let fin = serie.length; fin - 7 >= 0; fin -= 7) {
    bloques.unshift(
      serie.slice(fin - 7, fin).reduce((suma, valor) => suma + valor, 0),
    );
  }

  return bloques;
}

/**
 * Interés esperado de la semana siguiente con
 * Holt amortiguado sobre los bloques semanales.
 * Nivel inicial: primer bloque; tendencia inicial
 * 0 (conservadora). Con un solo bloque devuelve
 * ese bloque. Nunca es negativo.
 */
export function pronosticoSemanal(serie: readonly number[]): number {
  const bloques = bloquesSemanales(serie);

  if (bloques.length === 0) {
    return 0;
  }

  let nivel = bloques[0];
  let tendencia = 0;

  for (const valor of bloques.slice(1)) {
    const nivelAnterior = nivel;
    nivel =
      ALFA_NIVEL * valor +
      (1 - ALFA_NIVEL) * (nivel + PHI_AMORTIGUACION * tendencia);
    tendencia =
      BETA_TENDENCIA * (nivel - nivelAnterior) +
      (1 - BETA_TENDENCIA) * PHI_AMORTIGUACION * tendencia;
  }

  return Math.max(0, nivel + PHI_AMORTIGUACION * tendencia);
}

/** Pendiente por mínimos cuadrados (unidades por día). */
export function pendienteMinimosCuadrados(serie: readonly number[]): number {
  const n = serie.length;

  if (n < 2) {
    return 0;
  }

  const mediaX = (n - 1) / 2;
  const mediaY = serie.reduce((suma, valor) => suma + valor, 0) / n;
  let numerador = 0;
  let denominador = 0;

  serie.forEach((valor, indice) => {
    numerador += (indice - mediaX) * (valor - mediaY);
    denominador += (indice - mediaX) ** 2;
  });

  return denominador === 0 ? 0 : numerador / denominador;
}

export interface ResultadoTendencia {
  tendencia: Exclude<Tendencia, 'DATOS_INSUFICIENTES'>;
  /** Cambio estimado del interés diario en una semana. */
  cambioSemanal: number;
  /** Cambio semanal respecto al nivel medio, en %. `null` si el nivel medio es 0. */
  cambioSemanalPorcentual: number | null;
  diasUsados: number;
}

export function clasificarTendencia(
  serie: readonly number[],
): ResultadoTendencia {
  const ventana = serie.slice(-VENTANA_TENDENCIA);
  const media =
    ventana.length === 0
      ? 0
      : ventana.reduce((suma, valor) => suma + valor, 0) / ventana.length;
  const cambioSemanal = pendienteMinimosCuadrados(ventana) * 7;
  const relativo = media > 0 ? cambioSemanal / media : null;

  let tendencia: ResultadoTendencia['tendencia'] = 'ESTABLE';

  if (relativo !== null) {
    if (
      relativo >= UMBRAL_TENDENCIA_RELATIVO &&
      cambioSemanal >= UMBRAL_TENDENCIA_ABSOLUTO
    ) {
      tendencia = 'CRECIENTE';
    } else if (
      relativo <= -UMBRAL_TENDENCIA_RELATIVO &&
      cambioSemanal <= -UMBRAL_TENDENCIA_ABSOLUTO
    ) {
      tendencia = 'DECRECIENTE';
    }
  }

  return {
    tendencia,
    cambioSemanal: redondear(cambioSemanal, 2),
    cambioSemanalPorcentual:
      relativo === null ? null : redondear(relativo * 100),
    diasUsados: ventana.length,
  };
}

/**
 * Factores por día de la semana (0 = domingo) a
 * partir de las últimas 8 semanas completas.
 * Suman 7, así que no cambian el total semanal.
 */
export function factoresDiaSemana(
  serie: readonly number[],
  diasSemana: readonly number[],
): number[] {
  const factores = Array<number>(7).fill(1);

  if (serie.length < DIAS_PATRON_SEMANAL) {
    return factores;
  }

  const desde = serie.length - DIAS_PATRON_SEMANAL;
  const sumas = Array<number>(7).fill(0);
  const cuentas = Array<number>(7).fill(0);

  for (let i = desde; i < serie.length; i++) {
    sumas[diasSemana[i]] += serie[i];
    cuentas[diasSemana[i]] += 1;
  }

  const medias = sumas.map((suma, dia) =>
    cuentas[dia] ? suma / cuentas[dia] : 0,
  );
  const mediaGeneral = medias.reduce((suma, valor) => suma + valor, 0) / 7;

  if (mediaGeneral === 0) {
    return factores;
  }

  return medias.map((media) => media / mediaGeneral);
}

export interface ErroresValidacion {
  /** Suma de |real − pronóstico| en los días de validación. */
  errorAbsoluto: number;
  /** Suma de los valores reales de validación. */
  totalReal: number;
  observaciones: number;
  errorAbsolutoBase: number;
}

/**
 * Validación retrospectiva de un producto: se
 * entrena con todo salvo los últimos 7 días y se
 * compara contra esos 7. La línea base es la
 * media de los 7 días anteriores a la validación.
 */
export function validarRetrospectivamente(
  serie: readonly number[],
): ErroresValidacion | null {
  if (serie.length < DIAS_HISTORIAL_COMPLETO) {
    return null;
  }

  const entrenamiento = serie.slice(0, -DIAS_VALIDACION);
  const validacion = serie.slice(-DIAS_VALIDACION);
  const pronostico = pronosticoSemanal(entrenamiento) / DIAS_VALIDACION;
  const base =
    entrenamiento
      .slice(-DIAS_VALIDACION)
      .reduce((suma, valor) => suma + valor, 0) / DIAS_VALIDACION;

  return {
    errorAbsoluto: validacion.reduce(
      (suma, real) => suma + Math.abs(real - pronostico),
      0,
    ),
    totalReal: validacion.reduce((suma, real) => suma + real, 0),
    observaciones: validacion.length,
    errorAbsolutoBase: validacion.reduce(
      (suma, real) => suma + Math.abs(real - base),
      0,
    ),
  };
}

export interface MetricasError {
  mae: number | null;
  /** Error absoluto total / interés real total. `null` si el real total es 0. */
  wape: number | null;
  observaciones: number;
}

export function metricasError(
  errorAbsoluto: number,
  totalReal: number,
  observaciones: number,
): MetricasError {
  return {
    mae: observaciones > 0 ? redondear(errorAbsoluto / observaciones, 2) : null,
    wape: totalReal > 0 ? redondear(errorAbsoluto / totalReal, 3) : null,
    observaciones,
  };
}

export function calcularSuficiencia(
  diasObservados: number,
  diasConActividad: number,
): { suficiencia: Suficiencia; motivo: string | null } {
  if (diasObservados < DIAS_MINIMOS) {
    return {
      suficiencia: 'DATOS_INSUFICIENTES',
      motivo: `Hay ${diasObservados} día(s) de historial; se necesitan al menos ${DIAS_MINIMOS}.`,
    };
  }

  if (diasConActividad < DIAS_ACTIVOS_MINIMOS) {
    return {
      suficiencia: 'DATOS_INSUFICIENTES',
      motivo: `Solo ${diasConActividad} día(s) con interacciones; se necesitan al menos ${DIAS_ACTIVOS_MINIMOS}.`,
    };
  }

  if (diasObservados < DIAS_HISTORIAL_COMPLETO) {
    return {
      suficiencia: 'BASICA',
      motivo: `Menos de ${DIAS_HISTORIAL_COMPLETO} días de historial: estimación básica.`,
    };
  }

  return { suficiencia: 'COMPLETA', motivo: null };
}

/**
 * Confianza cualitativa (no es una probabilidad
 * calibrada). Combina historial, continuidad
 * (días con actividad / días observados) y el
 * error de la validación retrospectiva.
 */
export function calcularConfianza(
  suficiencia: Exclude<Suficiencia, 'DATOS_INSUFICIENTES'>,
  diasObservados: number,
  continuidad: number,
  validacion: MetricasError | null,
): Confianza {
  if (suficiencia === 'BASICA' || !validacion) {
    return 'BAJA';
  }

  const errorEstable =
    validacion.wape !== null
      ? validacion.wape <= 0.35
      : (validacion.mae ?? Infinity) <= 0.5;
  const errorAceptable =
    validacion.wape !== null
      ? validacion.wape <= 0.7
      : (validacion.mae ?? Infinity) <= 0.5;

  if (
    diasObservados >= DIAS_PATRON_SEMANAL &&
    continuidad >= 0.5 &&
    errorEstable
  ) {
    return 'ALTA';
  }

  if (continuidad >= 0.25 && errorAceptable) {
    return 'MEDIA';
  }

  return 'BAJA';
}

export function nivelInteres(pronostico: number): NivelInteres {
  if (pronostico >= INTERES_ALTO) {
    return 'ALTO';
  }

  return pronostico >= INTERES_MEDIO ? 'MEDIO' : 'BAJO';
}

export interface RiesgoStock {
  tipo: TipoRiesgoStock;
  nivel: 'ALTO' | 'MEDIO' | null;
  descripcion: string;
}

export const LIMITACION_STOCK =
  'No se registran ventas: el riesgo se basa en el stock actual y en el interés observado; no estima unidades vendidas ni fecha de agotamiento.';

export function evaluarRiesgoStock(entrada: {
  stock: number;
  suficiente: boolean;
  interesReciente: number;
  pronostico: number | null;
  nivel: NivelInteres | null;
  tendencia: Tendencia;
}): RiesgoStock {
  const { stock, suficiente, interesReciente, pronostico, nivel, tendencia } =
    entrada;

  if (stock <= 0 && (interesReciente > 0 || (pronostico ?? 0) > 0)) {
    return {
      tipo: 'SIN_STOCK_CON_INTERES',
      nivel: 'ALTO',
      descripcion: 'El producto tiene interés reciente, pero su stock es 0.',
    };
  }

  if (suficiente && nivel === 'ALTO' && stock > 0 && stock <= STOCK_BAJO) {
    return {
      tipo: 'INTERES_ALTO_STOCK_BAJO',
      nivel: 'ALTO',
      descripcion: `Interés alto esperado y solo ${stock} unidad(es) en stock.`,
    };
  }

  if (
    suficiente &&
    tendencia === 'CRECIENTE' &&
    stock > 0 &&
    stock <= STOCK_BAJO
  ) {
    return {
      tipo: 'CRECIENTE_STOCK_BAJO',
      nivel: 'MEDIO',
      descripcion: `El interés está creciendo y quedan ${stock} unidad(es).`,
    };
  }

  if (suficiente && tendencia === 'DECRECIENTE' && stock >= STOCK_ALTO) {
    return {
      tipo: 'STOCK_ALTO_INTERES_DECRECIENTE',
      nivel: 'MEDIO',
      descripcion: `El interés está bajando y hay ${stock} unidades en stock.`,
    };
  }

  if (!suficiente) {
    return {
      tipo: 'DATOS_INSUFICIENTES',
      nivel: null,
      descripcion: 'No hay historial suficiente para evaluar el riesgo.',
    };
  }

  return {
    tipo: 'SIN_RIESGO_DETECTADO',
    nivel: null,
    descripcion: 'No se detectó riesgo comercial de stock.',
  };
}

export interface Recomendacion {
  tipo: TipoRecomendacion;
  titulo: string;
  prioridad: Prioridad;
  motivo: string;
  evidencia: string[];
  limitacion: string;
}

export interface EntradaRecomendaciones {
  suficiente: boolean;
  motivoInsuficiencia: string | null;
  estado: boolean;
  stock: number;
  tieneImagen: boolean;
  diasObservados: number;
  totales: ConteoDiario;
  interesReciente: number;
  pronostico: number | null;
  nivel: NivelInteres | null;
  tendencia: Tendencia;
  cambioSemanalPorcentual: number | null;
  confianza: Confianza | null;
  riesgo: RiesgoStock;
}

const LIMITACION_PRONOSTICO =
  'Es una estimación basada en el historial de interacciones; no garantiza ventas.';

/** Reglas transparentes: cada recomendación cita los datos que la activan. */
export function generarRecomendaciones(
  e: EntradaRecomendaciones,
): Recomendacion[] {
  const recomendaciones: Recomendacion[] = [];
  const evidenciaInteres = [
    `Interés de los últimos 7 días: ${redondear(e.interesReciente)}`,
    ...(e.pronostico !== null
      ? [`Interés pronosticado (7 días): ${redondear(e.pronostico)}`]
      : []),
    `Stock actual: ${e.stock}`,
  ];

  if (e.riesgo.tipo === 'SIN_STOCK_CON_INTERES') {
    recomendaciones.push({
      tipo: 'CONSIDERAR_REPOSICION',
      titulo: 'Considerar reposición',
      prioridad: 'ALTA',
      motivo: e.riesgo.descripcion,
      evidencia: evidenciaInteres,
      limitacion: LIMITACION_STOCK,
    });
  } else if (
    e.riesgo.tipo === 'INTERES_ALTO_STOCK_BAJO' ||
    e.riesgo.tipo === 'CRECIENTE_STOCK_BAJO'
  ) {
    recomendaciones.push({
      tipo: 'CONSIDERAR_REPOSICION',
      titulo: 'Considerar reposición',
      prioridad: e.riesgo.tipo === 'INTERES_ALTO_STOCK_BAJO' ? 'ALTA' : 'MEDIA',
      motivo: e.riesgo.descripcion,
      evidencia: [
        ...evidenciaInteres,
        `Tendencia: ${e.tendencia.toLowerCase()}`,
      ],
      limitacion: LIMITACION_STOCK,
    });
  } else if (e.riesgo.tipo === 'STOCK_ALTO_INTERES_DECRECIENTE') {
    recomendaciones.push({
      tipo: 'REVISAR_STOCK',
      titulo: 'Revisar stock',
      prioridad: 'MEDIA',
      motivo: e.riesgo.descripcion,
      evidencia: [
        ...evidenciaInteres,
        `Cambio semanal del interés: ${e.cambioSemanalPorcentual ?? 0} %`,
      ],
      limitacion: LIMITACION_STOCK,
    });
  } else if (
    e.suficiente &&
    (e.tendencia === 'CRECIENTE' || e.nivel === 'ALTO') &&
    e.stock > STOCK_BAJO
  ) {
    recomendaciones.push({
      tipo: 'MANTENER_DISPONIBILIDAD',
      titulo: 'Mantener disponibilidad',
      prioridad: 'BAJA',
      motivo:
        e.tendencia === 'CRECIENTE'
          ? 'El interés está creciendo y hay stock suficiente.'
          : 'El interés esperado es alto y hay stock suficiente.',
      evidencia: evidenciaInteres,
      limitacion: LIMITACION_PRONOSTICO,
    });
  }

  if (e.estado && !e.tieneImagen) {
    recomendaciones.push({
      tipo: 'REVISAR_FOTOGRAFIA_O_DESCRIPCION',
      titulo: 'Agregar fotografía',
      prioridad: 'MEDIA',
      motivo: 'El producto no tiene una fotografía activa en el catálogo.',
      evidencia: [
        'Sin imagen principal',
        `Vistas en el periodo: ${e.totales.vistas}`,
      ],
      limitacion:
        'La relación entre fotografía e interés es una buena práctica, no un efecto medido en tu tienda.',
    });
  } else if (
    e.totales.vistas >= VISTAS_SIN_CONVERSION &&
    e.totales.contactos === 0 &&
    e.totales.favoritos === 0
  ) {
    recomendaciones.push({
      tipo: 'REVISAR_FOTOGRAFIA_O_DESCRIPCION',
      titulo: 'Revisar fotografía o descripción',
      prioridad: 'MEDIA',
      motivo:
        'El producto recibe vistas, pero ninguna termina en favorito ni contacto.',
      evidencia: [
        `Vistas en el periodo: ${e.totales.vistas}`,
        'Favoritos: 0',
        'Contactos: 0',
      ],
      limitacion:
        'No se conoce la causa: puede deberse al precio, la foto, la descripción u otros factores.',
    });
  }

  if (
    e.estado &&
    e.stock > 0 &&
    e.diasObservados >= DIAS_BAJA_VISIBILIDAD &&
    e.totales.vistas < VISTAS_BAJA_VISIBILIDAD
  ) {
    recomendaciones.push({
      tipo: 'AUMENTAR_VISIBILIDAD',
      titulo: 'Aumentar visibilidad',
      prioridad: 'BAJA',
      motivo: `Menos de ${VISTAS_BAJA_VISIBILIDAD} vistas en ${e.diasObservados} días con stock disponible.`,
      evidencia: [
        `Vistas en el periodo: ${e.totales.vistas}`,
        `Stock actual: ${e.stock}`,
      ],
      limitacion:
        'Se basa en vistas observadas; no mide el efecto de una acción de promoción.',
    });
  }

  if (recomendaciones.length === 0) {
    if (!e.suficiente) {
      recomendaciones.push({
        tipo: 'DATOS_INSUFICIENTES',
        titulo: 'Datos insuficientes',
        prioridad: 'BAJA',
        motivo: e.motivoInsuficiencia ?? 'No hay historial suficiente.',
        evidencia: [
          `Días de historial: ${e.diasObservados}`,
          `Vistas en el periodo: ${e.totales.vistas}`,
        ],
        limitacion: 'No se genera pronóstico hasta reunir más historial.',
      });
    } else if (e.confianza === 'BAJA') {
      recomendaciones.push({
        tipo: 'OBSERVAR',
        titulo: 'Observar antes de decidir',
        prioridad: 'BAJA',
        motivo:
          'La estimación tiene confianza baja; conviene esperar más datos antes de actuar.',
        evidencia: evidenciaInteres,
        limitacion: LIMITACION_PRONOSTICO,
      });
    }
  }

  return recomendaciones;
}
