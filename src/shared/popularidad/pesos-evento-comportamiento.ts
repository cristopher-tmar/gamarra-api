import {
  TipoEventoComportamiento,
} from '../../generated/prisma/enums';

/**
 * Peso de cada tipo de evento de comportamiento
 * al calcular la popularidad de un producto.
 *
 * Lo usan el análisis predictivo y el orden
 * predeterminado del catálogo, para que ambos
 * midan el interés de la misma forma.
 */
export const PESOS_EVENTO_COMPORTAMIENTO:
  Readonly<
    Record<
      TipoEventoComportamiento,
      number
    >
  > = {
    PRODUCTO_VISTO: 1,
    FAVORITO_AGREGADO: 4,
    FAVORITO_ELIMINADO: -2,
    BUSQUEDA_TEXTO: 1,
    BUSQUEDA_VISUAL: 2,
    RESULTADO_SELECCIONADO: 3,
    CONTACTO_WHATSAPP: 6,
  };
