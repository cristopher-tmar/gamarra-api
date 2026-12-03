import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoProcesamientoImagen,
} from '../generated/prisma/enums';
import {
  type ImagenParaProcesar,
  ProductoImagenesService,
} from '../producto-imagenes/producto-imagenes.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  construirConsultaPaginaCatalogo,
  construirConsultaTotalCatalogo,
  type FiltrosCatalogo,
} from './consultas/orden-catalogo';
import { ConsultarCatalogoDto } from './dto/consultar-catalogo.dto';
import { catalogoImagenSelect } from './selects/catalogo-imagen.select';

@Injectable()
export class CatalogoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly productoImagenesService:
      ProductoImagenesService,
  ) {}

  async listar(
    consultarCatalogoDto: ConsultarCatalogoDto,
  ) {
    const pagina =
      consultarCatalogoDto.pagina ?? 1;

    const limite =
      consultarCatalogoDto.limite ?? 12;

    const buscar =
      consultarCatalogoDto.buscar?.trim();

    const categoria =
      consultarCatalogoDto.categoria?.trim();

    const tiendaId =
      consultarCatalogoDto.tiendaId;

    const filtros: FiltrosCatalogo = {
      buscar: buscar || undefined,
      categoria: categoria || undefined,
      tiendaId,
    };

    const registrosAOmitir =
      (pagina - 1) * limite;

    /*
     * El orden predeterminado (disponibilidad,
     * imagen, popularidad y fecha) se calcula en
     * SQL antes de paginar. Ver orden-catalogo.ts.
     */
    const [
      resultadoTotal,
      idsPagina,
    ] = await this.prisma.$transaction([
      this.prisma.$queryRaw<
        { total: number }[]
      >(
        construirConsultaTotalCatalogo(
          filtros,
        ),
      ),

      this.prisma.$queryRaw<
        { id: number }[]
      >(
        construirConsultaPaginaCatalogo(
          filtros,
          limite,
          registrosAOmitir,
        ),
      ),
    ]);

    const total =
      Number(resultadoTotal[0]?.total ?? 0);

    const ids = idsPagina.map(
      (registro) => registro.id,
    );

    const productosSinOrden = ids.length === 0
      ? []
      : await this.prisma.producto.findMany({
        where: {
          id: {
            in: ids,
          },
        },
        select: {
          id: true,
          codigo: true,
          nombre: true,
          categoria: true,
          descripcion: true,
          precio: true,
          stock: true,
          atributos: true,
          fechaCreacion: true,
          tienda: {
            select: {
              id: true,
              codigo: true,
              nombre: true,
              galeria: true,
              piso: true,
              numeroLocal: true,
            },
          },
          imagenes: {
            where: {
              estado: true,
              estadoProcesamiento:
                EstadoProcesamientoImagen.PROCESADA,
            },
            select: catalogoImagenSelect,
            orderBy: [
              {
                principal: 'desc',
              },
              {
                orden: 'asc',
              },
              {
                id: 'asc',
              },
            ],
            take: 1,
          },
        },
      });

    // findMany no conserva el orden de "in";
    // se reordena según la consulta de la página.
    const productoPorId = new Map(
      productosSinOrden.map(
        (producto) => [producto.id, producto],
      ),
    );

    const productos = ids
      .map((id) => productoPorId.get(id))
      .filter(
        (
          producto,
        ): producto is (typeof productosSinOrden)[number] =>
          producto !== undefined,
      );

    const totalPaginas =
      total === 0
        ? 0
        : Math.ceil(total / limite);

    return {
      pagina,
      limite,
      total,
      totalPaginas,
      tienePaginaAnterior:
        pagina > 1,
      tienePaginaSiguiente:
        pagina < totalPaginas,
      filtros: {
        buscar: buscar ?? null,
        categoria: categoria ?? null,
        tiendaId: tiendaId ?? null,
      },
      productos: productos.map(
        ({
          imagenes,
          precio,
          ...producto
        }) => ({
          ...producto,
          precio: Number(precio),
          disponible: producto.stock > 0,
          imagenPrincipal:
            imagenes[0] ?? null,
        }),
      ),
    };
  }

  async obtenerDetalle(
    productoId: number,
  ) {
    const producto =
      await this.prisma.producto.findFirst({
        where: {
          id: productoId,
          estado: true,
          tienda: {
            estado: true,
          },
        },
        select: {
          id: true,
          codigo: true,
          nombre: true,
          categoria: true,
          descripcion: true,
          precio: true,
          stock: true,
          atributos: true,
          fechaCreacion: true,
          fechaModificacion: true,
          tienda: {
            select: {
              id: true,
              codigo: true,
              nombre: true,
              descripcion: true,
              galeria: true,
              piso: true,
              numeroLocal: true,
              telefono: true,
            },
          },
          imagenes: {
            where: {
              estado: true,
              estadoProcesamiento:
                EstadoProcesamientoImagen.PROCESADA,
            },
            select: catalogoImagenSelect,
            orderBy: [
              {
                principal: 'desc',
              },
              {
                orden: 'asc',
              },
              {
                id: 'asc',
              },
            ],
          },
        },
      });

    if (!producto) {
      throw new NotFoundException(
        `No existe un producto disponible con el ID ${productoId}`,
      );
    }

    const imagenPrincipal =
      producto.imagenes.find(
        (imagen) => imagen.principal,
      ) ??
      producto.imagenes[0] ??
      null;

    return {
      mensaje:
        'Detalle del producto obtenido correctamente',
      producto: {
        ...producto,
        precio: Number(producto.precio),
        disponible: producto.stock > 0,
        imagenPrincipal,
      },
    };
  }

  buscarPorImagen(
    archivo: ImagenParaProcesar,
    correlationId: string,
  ) {
    return this.productoImagenesService
      .buscarProductosPorImagen(
        archivo,
        correlationId,
      );
  }
}