// Contrato global del EventBus desacoplado (OCP / DIP).
import type { MixContextDTO, MixItemDTO } from './mix-builder.contract';

export interface AppEvents {
  'catalogo:saborSeleccionado': { productId: string };
  'catalogo:quitarSabor': { productId: string };
  'catalogo:cantidad80gCambiada': { productId: string; delta: 1 | -1 };
  'mix:contextoActualizado': MixContextDTO;
  'mix:agregadoAlCarrito': { item: MixItemDTO; isEdit: boolean };
  'mix:loteAgregadoAlCarrito': { items: Array<{ item: MixItemDTO; quantity: number }> };
  'carrito:editarItem': { item: MixItemDTO };
  'carrito:actualizado': { totalItems: number; totalClp: number };
  'carrito:abrirDrawer': { open: boolean };
  'checkout:pedidoCompletado': { folio: string };
}

export interface IEventBus {
  emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void;
  on<K extends keyof AppEvents>(event: K, fn: (payload: AppEvents[K]) => void): () => void;
}
