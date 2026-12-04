import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  compararMetrica,
  fechaLocal,
  sumarDias,
  ZONA_HORARIA_ANALITICA,
} from '../periodo-analitica';
import type {
  ConsultarPrediccionesDto,
  ConsultarRecomendacionesDto,
} from './dto/consultar-prediccion.dto';
import type {
  DescripcionMetodo,
  EvaluacionModelo,
  PeriodoPrediccion,
  PrediccionProducto,
  PrediccionProductoDetalle,
  PrediccionesVendedor,
  RecomendacionProducto,
  RecomendacionesVendedor,
} from './dto/respuestas-prediccion';
import {
  ALFA_NIVEL,
  BETA_TENDENCIA,
  calcularConfianza,
  calcularSuficiencia,
  clasificarTendencia,
  ConteoDiario,
  DIAS_ACTIVOS_MINIMOS,
  DIAS_HISTORIAL_COMPLETO,
  DIAS_MINIMOS,
  DIAS_PATRON_SEMANAL,
  DIAS_VALIDACION,
  evaluarRiesgoStock,
  factoresDiaSemana,
  generarRecomendaciones,
  INTERES_ALTO,
  INTERES_MEDIO,
  interesDiario,
  LIMITACION_STOCK,
  metricasError,
  nivelInteres,
  PHI_AMORTIGUACION,
  pronosticoSemanal,
  PESOS_INTERES,
  Prioridad,
  redondear,
  STOCK_ALTO,
  STOCK_BAJO,
  UMBRAL_TENDENCIA_ABSOLUTO,
  UMBRAL_TENDENCIA_RELATIVO,
  validarRetrospectivamente,
  VENTANA_TENDENCIA,
} from './modelo-prediccion';
import { consultaConteosDiarios } from './prediccion-vendedor.sql';

type FilaConteo = ConteoDiario & {
  productoId: number;
  dia: string;
  eventosDePrueba: number;
};

interface ProductoBase {
  id: number;
  codigo: string;
  nombre: string;
  categoria: string;
  stock: number;
  estado: boolean;
  fechaCreacion: Date;
  tienda: { id: number; codigo: string; nombre: string };
  imagenes: { id: number; url: string }[];
}

interface CalculoProducto {
  prediccion: PrediccionProducto;
  serie: { fecha: string; interes: number; conteo: ConteoDiario }[];
  nivelDiario: number | null;
  factores: number[];
  validacion: ReturnType<typeof validarRetrospectivamente>;
}

const CERO: ConteoDiario = {
  vistas: 0,
  favoritos: 0,
  favoritosEliminados: 0,
  contactos: 0,
  seleccionesBusqueda: 0,
};

const ORDEN_PRIORIDAD: Record<Prioridad, number> = {
  ALTA: 0,
  MEDIA: 1,
  BAJA: 2,
};

const ORDEN_TIPO = [
  'CONSIDERAR_REPOSICION',
  'REVISAR_STOCK',
  'REVISAR_FOTOGRAFIA_O_DESCRIPCION',
  'MANTENER_DISPONIBILIDAD',
  'AUMENTAR_VISIBILIDAD',
  'OBSERVAR',
  'DATOS_INSUFICIENTES',
];

export const DESCRIPCION_METODO: DescripcionMetodo = {
  nombre:
    'Suavizamiento exponencial con tendencia amortiguada (Holt) sobre semanas',
  variable:
    'Interés diario = max(0, Σ peso × eventos del día); mismos pesos que el orden del catálogo.',
  pesos: { ...PESOS_INTERES },
  parametros: {
    alfa: ALFA_NIVEL,
    beta: BETA_TENDENCIA,
    phi: PHI_AMORTIGUACION,
  },
  umbrales: {
    diasMinimos: DIAS_MINIMOS,
    diasConActividadMinimos: DIAS_ACTIVOS_MINIMOS,
    diasHistorialCompleto: DIAS_HISTORIAL_COMPLETO,
    diasPatronSemanal: DIAS_PATRON_SEMANAL,
    ventanaTendencia: VENTANA_TENDENCIA,
    tendenciaRelativaSemanal: UMBRAL_TENDENCIA_RELATIVO,
    tendenciaAbsolutaSemanal: UMBRAL_TENDENCIA_ABSOLUTO,
    interesAlto: INTERES_ALTO,
    interesMedio: INTERES_MEDIO,
    stockBajo: STOCK_BAJO,
    stockAlto: STOCK_ALTO,
  },
  limitaciones: [
    'Es una estimación a partir de interacciones registradas; no predice ventas.',
    'La confianza es cualitativa (baja, media, alta), no una probabilidad calibrada.',
    LIMITACION_STOCK,
    'Los productos con poco historial no reciben pronóstico.',
  ],
};

function diaSemana(fecha: string): number {
  return new Date(`${fecha}T00:00:00Z`).getUTCDay();
}

function sumarConteos(conteos: ConteoDiario[]): ConteoDiario {
  return conteos.reduce(
    (total, c) => ({
      vistas: total.vistas + c.vistas,
      favoritos: total.favoritos + c.favoritos,
      favoritosEliminados: total.favoritosEliminados + c.favoritosEliminados,
      contactos: total.contactos + c.contactos,
      seleccionesBusqueda: total.seleccionesBusqueda + c.seleccionesBusqueda,
    }),
    { ...CERO },
  );
}

/**
 * Proyección del interés de los productos del
 * comerciante autenticado. Se calcula bajo
 * demanda con el historial real de eventos.
 */
@Injectable()
export class PrediccionVendedorService {
  /** Reloj inyectable para las pruebas. */
  ahora: () => Date = () => new Date();

  constructor(private readonly prisma: PrismaService) {}

  periodo(diasHistorico: number, horizonte: number): PeriodoPrediccion {
    const instante = this.ahora();
    const hoy = fechaLocal(instante, ZONA_HORARIA_ANALITICA);
    const hasta = sumarDias(hoy, -1);

    return {
      generadoEn: instante.toISOString(),
      zonaHoraria: ZONA_HORARIA_ANALITICA,
      historial: {
        desde: sumarDias(hasta, -(diasHistorico - 1)),
        hasta,
        dias: diasHistorico,
      },
      horizonte: {
        desde: hoy,
        hasta: sumarDias(hoy, horizonte - 1),
        dias: horizonte,
      },
    };
  }

  async predicciones(
    usuarioId: number,
    consulta: ConsultarPrediccionesDto,
  ): Promise<PrediccionesVendedor> {
    const periodo = this.periodo(consulta.diasHistorico, consulta.horizonte);
    const calculos = await this.calcular(usuarioId, periodo);
    const todas = calculos.map((c) => c.prediccion);

    const filtradas = (
      consulta.tendencia
        ? todas.filter((p) => p.tendencia.clasificacion === consulta.tendencia)
        : todas
    ).sort(
      (a, b) =>
        (b.pronostico?.interesPronosticado ?? -1) -
          (a.pronostico?.interesPronosticado ?? -1) ||
        b.historial.interesReciente - a.historial.interesReciente ||
        a.nombre.localeCompare(b.nombre, 'es'),
    );

    const { page, limit } = consulta;
    const total = filtradas.length;
    const contar = <K extends string>(clave: (p: PrediccionProducto) => K) =>
      todas.reduce<Partial<Record<K, number>>>((acumulado, p) => {
        const k = clave(p);
        acumulado[k] = (acumulado[k] ?? 0) + 1;
        return acumulado;
      }, {});

    return {
      periodo,
      metodo: DESCRIPCION_METODO,
      evaluacion: this.evaluar(calculos),
      resumen: {
        productos: todas.length,
        porTendencia: contar((p) => p.tendencia.clasificacion),
        porConfianza: contar((p) => p.confianza ?? 'SIN_PRONOSTICO'),
        porRiesgoStock: contar((p) => p.riesgoStock.tipo),
      },
      pagina: page,
      limite: limit,
      total,
      totalPaginas: total === 0 ? 0 : Math.ceil(total / limit),
      productos: filtradas.slice((page - 1) * limit, page * limit),
    };
  }

  async prediccionProducto(
    usuarioId: number,
    productoId: number,
    diasHistorico: number,
    horizonte: number,
  ): Promise<PrediccionProductoDetalle> {
    const periodo = this.periodo(diasHistorico, horizonte);
    const [calculo] = await this.calcular(usuarioId, periodo, productoId);

    if (!calculo) {
      // Mismo error para un producto inexistente o
      // de otro comerciante: no se revela cuál es.
      throw new NotFoundException('Producto no encontrado');
    }

    const pronosticoDiario =
      calculo.nivelDiario === null
        ? []
        : Array.from({ length: horizonte }, (_, indice) => {
            const fecha = sumarDias(periodo.horizonte.desde, indice);

            return {
              fecha,
              interes: redondear(
                (calculo.nivelDiario ?? 0) * calculo.factores[diaSemana(fecha)],
                2,
              ),
            };
          });

    return {
      periodo,
      metodo: DESCRIPCION_METODO,
      producto: calculo.prediccion,
      serieHistorica: calculo.serie.map((punto) => ({
        fecha: punto.fecha,
        interes: punto.interes,
        ...punto.conteo,
      })),
      pronosticoDiario,
    };
  }

  async recomendaciones(
    usuarioId: number,
    consulta: ConsultarRecomendacionesDto,
  ): Promise<RecomendacionesVendedor> {
    const periodo = this.periodo(consulta.diasHistorico, consulta.horizonte);
    const calculos = await this.calcular(usuarioId, periodo);

    const todas: RecomendacionProducto[] = calculos
      .flatMap(({ prediccion }) =>
        prediccion.recomendaciones.map((recomendacion) => ({
          ...recomendacion,
          producto: {
            productoId: prediccion.productoId,
            codigo: prediccion.codigo,
            nombre: prediccion.nombre,
            imagenPrincipal: prediccion.imagenPrincipal,
            stock: prediccion.stock,
            tendencia: prediccion.tendencia.clasificacion,
            confianza: prediccion.confianza,
          },
        })),
      )
      .sort(
        (a, b) =>
          ORDEN_PRIORIDAD[a.prioridad] - ORDEN_PRIORIDAD[b.prioridad] ||
          ORDEN_TIPO.indexOf(a.tipo) - ORDEN_TIPO.indexOf(b.tipo) ||
          a.producto.nombre.localeCompare(b.producto.nombre, 'es'),
      );

    return {
      periodo,
      total: todas.length,
      porPrioridad: {
        ALTA: todas.filter((r) => r.prioridad === 'ALTA').length,
        MEDIA: todas.filter((r) => r.prioridad === 'MEDIA').length,
        BAJA: todas.filter((r) => r.prioridad === 'BAJA').length,
      },
      recomendaciones: todas.slice(0, consulta.limit),
    };
  }

  /**
   * Dos lecturas en total (productos con su
   * imagen principal, y conteos diarios), sin
   * importar cuántos productos tenga el vendedor.
   */
  private async calcular(
    usuarioId: number,
    periodo: PeriodoPrediccion,
    productoId: number | null = null,
  ): Promise<CalculoProducto[]> {
    const [productos, filas] = await Promise.all([
      this.prisma.producto.findMany({
        where: {
          tienda: { usuarioId },
          ...(productoId === null ? {} : { id: productoId }),
        },
        select: {
          id: true,
          codigo: true,
          nombre: true,
          categoria: true,
          stock: true,
          estado: true,
          fechaCreacion: true,
          tienda: { select: { id: true, codigo: true, nombre: true } },
          imagenes: {
            where: { estado: true },
            select: { id: true, url: true },
            orderBy: [{ principal: 'desc' }, { orden: 'asc' }, { id: 'asc' }],
            take: 1,
          },
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.$queryRaw<FilaConteo[]>(
        consultaConteosDiarios(
          usuarioId,
          periodo.historial.desde,
          periodo.historial.hasta,
          periodo.zonaHoraria,
          productoId,
        ),
      ),
    ]);

    const porProducto = new Map<number, Map<string, FilaConteo>>();

    for (const fila of filas) {
      const dias = porProducto.get(fila.productoId) ?? new Map();
      dias.set(fila.dia, fila);
      porProducto.set(fila.productoId, dias);
    }

    return productos.map((producto) =>
      this.predecir(
        producto,
        porProducto.get(producto.id) ?? new Map(),
        periodo,
      ),
    );
  }

  private predecir(
    producto: ProductoBase,
    dias: Map<string, FilaConteo>,
    periodo: PeriodoPrediccion,
  ): CalculoProducto {
    const { historial } = periodo;
    const creado = fechaLocal(producto.fechaCreacion, periodo.zonaHoraria);
    const inicio = creado > historial.desde ? creado : historial.desde;

    const serie: CalculoProducto['serie'] = [];
    let eventosDePrueba = 0;

    for (
      let fecha = inicio;
      fecha <= historial.hasta;
      fecha = sumarDias(fecha, 1)
    ) {
      const fila = dias.get(fecha);
      const conteo: ConteoDiario = fila
        ? {
            vistas: Number(fila.vistas),
            favoritos: Number(fila.favoritos),
            favoritosEliminados: Number(fila.favoritosEliminados),
            contactos: Number(fila.contactos),
            seleccionesBusqueda: Number(fila.seleccionesBusqueda),
          }
        : { ...CERO };

      eventosDePrueba += Number(fila?.eventosDePrueba ?? 0);
      serie.push({ fecha, interes: interesDiario(conteo), conteo });
    }

    const valores = serie.map((punto) => punto.interes);
    const diasObservados = serie.length;
    const diasConActividad = valores.filter((v) => v > 0).length;
    const continuidad =
      diasObservados > 0 ? diasConActividad / diasObservados : 0;
    const totales = sumarConteos(serie.map((punto) => punto.conteo));
    const interesReciente = valores.slice(-7).reduce((s, v) => s + v, 0);
    const { suficiencia, motivo } = calcularSuficiencia(
      diasObservados,
      diasConActividad,
    );
    const suficiente = suficiencia !== 'DATOS_INSUFICIENTES';

    let nivelDiario: number | null = null;
    let factores = Array<number>(7).fill(1);
    let tendencia: PrediccionProducto['tendencia'] = {
      clasificacion: 'DATOS_INSUFICIENTES',
      cambioSemanal: null,
      cambioSemanalPorcentual: null,
      diasUsados: 0,
    };
    let pronostico: PrediccionProducto['pronostico'] = null;
    let confianza: PrediccionProducto['confianza'] = null;
    const validacion = suficiente ? validarRetrospectivamente(valores) : null;
    const errorValidacion = validacion
      ? metricasError(
          validacion.errorAbsoluto,
          validacion.totalReal,
          validacion.observaciones,
        )
      : null;

    if (suficiente) {
      // Pronóstico semanal (horizonte de 7 días) repartido por día.
      nivelDiario = pronosticoSemanal(valores) / 7;
      factores = factoresDiaSemana(
        valores,
        serie.map((punto) => diaSemana(punto.fecha)),
      );

      const resultado = clasificarTendencia(valores);
      tendencia = {
        clasificacion: resultado.tendencia,
        cambioSemanal: resultado.cambioSemanal,
        cambioSemanalPorcentual: resultado.cambioSemanalPorcentual,
        diasUsados: resultado.diasUsados,
      };

      const interesPronosticado = redondear(
        nivelDiario * periodo.horizonte.dias,
      );
      const variacion = compararMetrica(
        interesPronosticado,
        redondear(interesReciente),
      );

      pronostico = {
        interesPronosticado,
        nivel: nivelInteres(interesPronosticado),
        variacionPorcentual: variacion.variacionPorcentual,
        comparable: variacion.comparable,
        usaPatronSemanal: diasObservados >= DIAS_PATRON_SEMANAL,
      };
      confianza = calcularConfianza(
        suficiencia,
        diasObservados,
        continuidad,
        errorValidacion,
      );
    }

    const riesgo = evaluarRiesgoStock({
      stock: producto.stock,
      suficiente,
      interesReciente,
      pronostico: pronostico?.interesPronosticado ?? null,
      nivel: pronostico?.nivel ?? null,
      tendencia: tendencia.clasificacion,
    });
    const imagen = producto.imagenes[0] ?? null;
    const periodoRecomendacion = {
      desde: inicio <= historial.hasta ? inicio : historial.hasta,
      hasta: historial.hasta,
      dias: diasObservados,
    };

    const recomendaciones = generarRecomendaciones({
      suficiente,
      motivoInsuficiencia: motivo,
      estado: producto.estado,
      stock: producto.stock,
      tieneImagen: imagen !== null,
      diasObservados,
      totales,
      interesReciente,
      pronostico: pronostico?.interesPronosticado ?? null,
      nivel: pronostico?.nivel ?? null,
      tendencia: tendencia.clasificacion,
      cambioSemanalPorcentual: tendencia.cambioSemanalPorcentual,
      confianza,
      riesgo,
    }).map((recomendacion) => ({
      ...recomendacion,
      periodo: periodoRecomendacion,
      horizonteDias: periodo.horizonte.dias,
    }));

    return {
      prediccion: {
        productoId: producto.id,
        codigo: producto.codigo,
        nombre: producto.nombre,
        categoria: producto.categoria,
        imagenPrincipal: imagen,
        tienda: producto.tienda,
        stock: producto.stock,
        estado: producto.estado,
        historial: {
          desde: periodoRecomendacion.desde,
          hasta: historial.hasta,
          diasObservados,
          diasConActividad,
          continuidad: redondear(continuidad, 2),
          totales,
          interesTotal: redondear(valores.reduce((s, v) => s + v, 0)),
          interesReciente: redondear(interesReciente),
          eventosDePrueba,
        },
        suficiencia: { estado: suficiencia, motivo },
        tendencia,
        pronostico,
        confianza,
        validacion: errorValidacion,
        riesgoStock: { ...riesgo, limitacion: LIMITACION_STOCK },
        recomendaciones,
      },
      serie,
      nivelDiario,
      factores,
      validacion,
    };
  }

  /** Validación retrospectiva agregada de todos los productos evaluables. */
  private evaluar(calculos: CalculoProducto[]): EvaluacionModelo {
    const evaluables = calculos.filter((c) => c.validacion !== null);

    if (evaluables.length === 0) {
      return {
        disponible: false,
        motivo: `Ningún producto tiene ${DIAS_HISTORIAL_COMPLETO} días de historial suficiente para separar ${DIAS_VALIDACION} días de validación.`,
        productosEvaluados: 0,
        diasValidacion: DIAS_VALIDACION,
        modelo: null,
        lineaBase: null,
      };
    }

    let error = 0;
    let errorBase = 0;
    let real = 0;
    let observaciones = 0;

    for (const { validacion } of evaluables) {
      if (validacion) {
        error += validacion.errorAbsoluto;
        errorBase += validacion.errorAbsolutoBase;
        real += validacion.totalReal;
        observaciones += validacion.observaciones;
      }
    }

    return {
      disponible: true,
      motivo:
        real === 0
          ? 'Los días de validación no tuvieron interacciones: el WAPE no se puede calcular.'
          : null,
      productosEvaluados: evaluables.length,
      diasValidacion: DIAS_VALIDACION,
      modelo: metricasError(error, real, observaciones),
      lineaBase: metricasError(errorBase, real, observaciones),
    };
  }
}
