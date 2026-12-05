/**
 * ============================================================================
 * QUÉ HACE:
 * Lógica pura de validación, armado de mensaje WhatsApp e implementación de
 * `IPaymentProvider` para el módulo `checkout-whatsapp`.
 * Incluye las 16 regiones de Chile, comuna y modalidad de despacho Blue Express
 * (`domicilio` vs `sucursal`) para evitar ida y vuelta manual por WhatsApp.
 *
 * QUÉ PUEDES EDITAR AQUÍ:
 * - `CHILE_REGIONS`: listado oficial de regiones mostradas en el selector.
 * - Textos del mensaje WhatsApp en `buildWhatsAppOrderMessage()`.
 *
 * CON QUÉ MÓDULO CONECTA:
 * - Implementa contratos de `src/contracts/checkout.contract.ts`.
 * - Usa `SOCIAL_LINKS`, `BUSINESS_RULES` y `formatClp` desde `src/shared/config.ts`.
 * - Registra pedidos opcionalmente vía `orderRepository` (`src/features/gestion-datos`).
 * ============================================================================
 */
import type { CartStateDTO } from '../../../contracts/carrito.contract';
import type {
  CustomerOrderDTO,
  IPaymentProvider,
  OrderResultDTO,
  ShippingDestinationType,
} from '../../../contracts/checkout.contract';
import type { BagSizeId, MixProfile } from '../../../contracts/mix-builder.contract';
import { BUSINESS_RULES, SOCIAL_LINKS, formatClp } from '../../../shared/config';
import { orderRepository } from '../../gestion-datos';

export const CHILE_REGIONS: readonly string[] = [
  'Arica y Parinacota',
  'Tarapacá',
  'Antofagasta',
  'Atacama',
  'Coquimbo',
  'Valparaíso',
  'Metropolitana de Santiago',
  "O'Higgins",
  'Maule',
  'Ñuble',
  'Biobío',
  'La Araucanía',
  'Los Ríos',
  'Los Lagos',
  'Aysén',
  'Magallanes y la Antártica Chilena',
] as const;

export interface SimpleCheckoutFormInput {
  nombre: string;
  correo: string;
  modalidadEnvio: ShippingDestinationType;
  region: string;
  comuna: string;
  direccion: string;
  honeypot?: string;
}

export interface CheckoutFormErrors {
  nombre?: string;
  correo?: string;
  region?: string;
  comuna?: string;
  direccion?: string;
}

const PROFILE_LABELS: Record<MixProfile, string> = {
  'dulce-acido': 'Dulce / Ácido',
  salado: 'Salado',
  libre: 'Individual 80 g',
};

const TIER_LABELS: Record<BagSizeId, string> = {
  '80g': '80 g',
  '500g': '500 g',
  '1kg': '1 kg',
  '2kg': '2 kg',
  '3kg': '3 kg',
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Valida los datos del cliente y despacho Blue Express (Domicilio o Sucursal).
 */
export function validateCheckoutForm(input: SimpleCheckoutFormInput): {
  valid: boolean;
  errors: CheckoutFormErrors;
  cleaned: SimpleCheckoutFormInput;
} {
  const nombre = input.nombre.trim().replace(/\s+/g, ' ');
  const correo = input.correo.trim();
  const modalidadEnvio: ShippingDestinationType =
    input.modalidadEnvio === 'sucursal' ? 'sucursal' : 'domicilio';
  const region = input.region.trim();
  const comuna = input.comuna.trim().replace(/\s+/g, ' ');
  const direccion = input.direccion.trim().replace(/\s+/g, ' ');
  const honeypot = (input.honeypot ?? '').trim();

  const errors: CheckoutFormErrors = {};

  if (nombre.length < 3) {
    errors.nombre = 'Ingresa tu nombre y apellido.';
  }

  if (!EMAIL_REGEX.test(correo)) {
    errors.correo = 'Ingresa un correo electrónico válido.';
  }

  if (!region) {
    errors.region = 'Selecciona tu región.';
  }

  if (comuna.length < 2) {
    errors.comuna = 'Ingresa tu comuna.';
  }

  if (direccion.length < 5) {
    errors.direccion =
      modalidadEnvio === 'sucursal'
        ? 'Indica el nombre o calle de la sucursal Blue Express.'
        : 'Ingresa la dirección completa de tu domicilio.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    cleaned: {
      nombre,
      correo,
      modalidadEnvio,
      region,
      comuna,
      direccion,
      honeypot,
    },
  };
}

/**
 * Construye el mensaje completo para enviar el pedido por WhatsApp,
 * incluyendo modalidad Blue Express, región, comuna y detalle de bolsas.
 */
export function buildWhatsAppOrderMessage(
  customer: CustomerOrderDTO,
  cart: CartStateDTO,
  folio?: string
): string {
  const lines: string[] = ['¡Hola GoManía! Quiero finalizar mi compra:'];

  if (folio && folio.trim() !== '') {
    lines.push(`N° de pedido: ${folio.trim()}`);
  }

  const modalityLabel =
    customer.modalidadEnvio === 'sucursal'
      ? 'Retiro en sucursal Blue Express (por pagar)'
      : 'Envío a domicilio Blue Express (por pagar)';
  const addressLabel =
    customer.modalidadEnvio === 'sucursal' ? 'Sucursal Blue Express' : 'Dirección';

  lines.push(
    '',
    '*Datos del cliente y despacho*',
    `• Nombre y apellido: ${customer.nombre}`,
    `• Correo electrónico: ${customer.correo}`,
    `• Modalidad: ${modalityLabel}`,
    `• Región y comuna: ${[customer.comuna, customer.region].filter(Boolean).join(', ') || 'Por confirmar'}`,
    `• ${addressLabel}: ${customer.direccion || 'Por confirmar'}`,
    '',
    '*Detalle del pedido*'
  );

  cart.entries.forEach((entry, index) => {
    const { item, quantity } = entry;
    const bagType = item.tierId === '80g' ? 'Bolsita' : 'Mix';
    const tierLabel = TIER_LABELS[item.tierId] ?? item.tierId;
    const profileLabel = PROFILE_LABELS[item.profile] ?? item.profile;
    const lineTotal = formatClp(item.priceClp * quantity);

    lines.push(
      `${index + 1}. ${quantity}× ${bagType} ${tierLabel} (${profileLabel}) — ${lineTotal}`
    );

    item.flavors.forEach((flavor) => {
      lines.push(`   - ${flavor.nombre} (${flavor.grams} g)`);
    });
  });

  lines.push(
    '',
    `*Total productos:* ${formatClp(cart.totalClp)} (${cart.totalItems} ${cart.totalItems === 1 ? 'bolsa' : 'bolsas'})`,
    `*Envío:* ${BUSINESS_RULES.shippingNote}`,
    '',
    `Al finalizar la compra por aquí, por favor enviar el código de seguimiento a mi correo (${customer.correo}) y a este WhatsApp para revisar el estado de mi pedido.`
  );

  return lines.join('\n');
}

export function buildWhatsAppUrl(
  messageText: string,
  whatsappNumber: string = SOCIAL_LINKS.whatsappNumber
): string {
  const digits = whatsappNumber.replace(/\D/g, '');
  const encodedText = encodeURIComponent(messageText);
  return digits
    ? `https://wa.me/${digits}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

export class WhatsAppPaymentAdapter implements IPaymentProvider {
  readonly providerName = 'whatsapp';

  async initiatePayment(
    order: CustomerOrderDTO,
    cart: CartStateDTO,
    folio: string
  ): Promise<string> {
    const messageText = buildWhatsAppOrderMessage(order, cart, folio);
    return buildWhatsAppUrl(messageText);
  }
}

const defaultPaymentProvider = new WhatsAppPaymentAdapter();

export async function submitWhatsAppOrder(
  input: SimpleCheckoutFormInput,
  cart: CartStateDTO
): Promise<OrderResultDTO> {
  const customer: CustomerOrderDTO = {
    nombre: input.nombre,
    correo: input.correo,
    entrega: 'blue-express',
    modalidadEnvio: input.modalidadEnvio,
    region: input.region,
    comuna: input.comuna,
    direccion: input.direccion,
    notas:
      input.modalidadEnvio === 'sucursal'
        ? 'Retiro en sucursal Blue Express'
        : 'Despacho a domicilio Blue Express',
    honeypot: input.honeypot,
  };

  let folio = '';
  let savedOnline = false;

  try {
    const response = await orderRepository.createOrder(customer, cart);
    if (response.ok) {
      folio = response.folio;
      savedOnline = true;
    }
  } catch {
    // Respaldo directo por WhatsApp si el proxy no responde
  }

  const messageText = buildWhatsAppOrderMessage(customer, cart, folio);
  const whatsappUrl = await defaultPaymentProvider.initiatePayment(
    customer,
    cart,
    folio
  );

  return {
    folio,
    savedOnline,
    whatsappUrl,
    messageText,
  };
}
