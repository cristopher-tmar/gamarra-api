import type {
  ComparacionMetrica,
  PeriodoAnalitica,
} from '../periodo-analitica';
import type {
  AgrupacionSerie,
  DireccionOrden,
  OrdenProductos,
} from './consultar-analitica.dto';

/**
 * Contratos de la analítica del vendedor.
 *
 * Son métricas históricas y descriptivas de
 * eventos reales de los productos de las
 * tiendas del comerciante autenticado; no son
 * predicciones.
 *
 * Definiciones (eventos de `evento_comportamiento`):
 *  - vistas: PRODUCTO_VISTO (las repetidas en 30
 *    minutos se descartan al registrarse).
 *  - favoritos: FAVORITO_AGREGADO.
 *  - favoritosEliminados: FAVORITO_ELIMINADO.
 *  - contactos: CONTACTO_WHATSAPP.
 *  - seleccionesBusqueda: RESULTADO_SELECCIONADO
 *    (producto elegido desde una búsqueda).
 *  - interacciones: suma de los cinco anteriores.
 * BUSQUEDA_TEXTO y BUSQUEDA_VISUAL no tienen
 * producto y no se atribuyen a ningún vendedor.
 */

export interface MetricasEventos {
  vistas: number;
  favoritos: number;
  favoritosEliminados: number;
  contactos: number;
  seleccionesBusqueda: number;
  interacciones: number;
}

export interface ResumenAnaliticaVendedor {
  periodo: PeriodoAnalitica;
  metricas: {
    [K in keyof MetricasEventos]: ComparacionMetrica;
  } & {
    /** Productos con al menos un evento en el periodo. */
    productosConActividad: ComparacionMetrica;
  };
  /** Estado actual del catálogo del vendedor (no depende del periodo). */
  inventario: {
    productosRegistrados: number;
    productosActivos: number;
    /** Favoritos guardados hoy en la tabla `favorito`. */
    favoritosActuales: number;
  };
}

export interface PuntoSerieAnalitica extends MetricasEventos {
  /** Día (YYYY-MM-DD) o lunes de la semana ISO. */
  periodo: string;
  /** Primer día cubierto por el punto (recortado al periodo). */
  desde: string;
  /** Último día cubierto por el punto, inclusive. */
  hasta: string;
}

export interface SerieAnaliticaVendedor {
  periodo: PeriodoAnalitica;
  agrupacion: AgrupacionSerie;
  /** Orden cronológico ascendente, sin huecos. */
  puntos: PuntoSerieAnalitica[];
}

export interface ProductoAnalitica extends MetricasEventos {
  productoId: number;
  codigo: string;
  nombre: string;
  categoria: string;
  imagenPrincipal: {
    id: number;
    url: string;
  } | null;
  tienda: {
    id: number;
    codigo: string;
    nombre: string;
  };
  stock: number;
  estado: boolean;
  /** Favoritos guardados hoy (estado actual, no del periodo). */
  favoritosActuales: number;
  /**
   * Contactos por cada 100 vistas del periodo:
   * contactos / vistas × 100, con un decimal.
   * `null` si no hubo vistas. Puede superar 100
   * si una persona contacta varias veces.
   */
  tasaContacto: number | null;
}

export interface ProductosAnaliticaVendedor {
  periodo: PeriodoAnalitica;
  pagina: number;
  limite: number;
  total: number;
  totalPaginas: number;
  orden: OrdenProductos;
  direccion: DireccionOrden;
  productos: ProductoAnalitica[];
}
