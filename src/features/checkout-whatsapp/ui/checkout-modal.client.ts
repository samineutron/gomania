/**
 * ============================================================================
 * QUÉ HACE:
 * Controlador de cliente para la ventana flotante de checkout por WhatsApp
 * (`CheckoutModal.astro`):
 * - Se abre al recibir `gomania:irACheckout` desde el carrito.
 * - Valida nombre, correo, modalidad Blue Express (domicilio/sucursal),
 *   región, comuna y dirección/sucursal.
 * - Registra el pedido (si el proxy está activo) y abre WhatsApp con el
 *   resumen completo, mostrando confirmación modal antes de vaciar el carrito.
 *
 * CON QUÉ MÓDULO CONECTA:
 * - Usa `submitWhatsAppOrder` y `validateCheckoutForm` desde `../index`.
 * - Escucha `gomania:irACheckout` y emite `checkout:pedidoCompletado` en `eventBus`.
 * ============================================================================
 */
import type { CartStateDTO } from '../../../contracts/carrito.contract';
import type {
  OrderResultDTO,
  ShippingDestinationType,
} from '../../../contracts/checkout.contract';
import { formatClp } from '../../../shared/config';
import { eventBus } from '../../../shared/event-bus';
import { showCandyToast } from '../../../shared/motion-fx';
import { carritoStore } from '../../carrito';
import {
  submitWhatsAppOrder,
  validateCheckoutForm,
  type CheckoutFormErrors,
} from '../index';

interface CheckoutModalDom {
  root: HTMLElement;
  overlay: HTMLElement;
  closeBtn: HTMLButtonElement;
  stepForm: HTMLElement;
  stepConfirm: HTMLElement;
  summaryText: HTMLElement;
  form: HTMLFormElement;
  nombreInput: HTMLInputElement;
  correoInput: HTMLInputElement;
  modalityButtons: HTMLButtonElement[];
  regionSelect: HTMLSelectElement;
  comunaInput: HTMLInputElement;
  direccionLabel: HTMLElement;
  direccionInput: HTMLInputElement;
  honeypotInput: HTMLInputElement;
  errorNombre: HTMLElement;
  errorCorreo: HTMLElement;
  errorRegion: HTMLElement;
  errorComuna: HTMLElement;
  errorDireccion: HTMLElement;
  cancelBtn: HTMLButtonElement;
  submitBtn: HTMLButtonElement;
  submitLabel: HTMLElement;
  folioBadge: HTMLElement;
  confirmDesc: HTMLElement;
  reopenWaLink: HTMLAnchorElement;
  copyMsgBtn: HTMLButtonElement;
  backToFormBtn: HTMLButtonElement;
  confirmFinishBtn: HTMLButtonElement;
}

function queryCheckoutDom(): CheckoutModalDom | null {
  const root = document.getElementById('gm-checkout-modal');
  if (!root) return null;

  const overlay = root.querySelector<HTMLElement>('[data-checkout-overlay]');
  const closeBtn = root.querySelector<HTMLButtonElement>('[data-checkout-close]');
  const stepForm = root.querySelector<HTMLElement>('[data-checkout-step="form"]');
  const stepConfirm = root.querySelector<HTMLElement>('[data-checkout-step="confirm"]');
  const summaryText = root.querySelector<HTMLElement>('[data-checkout-summary]');
  const form = root.querySelector<HTMLFormElement>('[data-checkout-form]');
  const nombreInput = root.querySelector<HTMLInputElement>('[data-checkout-nombre]');
  const correoInput = root.querySelector<HTMLInputElement>('[data-checkout-correo]');
  const modalityButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-checkout-modality]')
  );
  const regionSelect = root.querySelector<HTMLSelectElement>('[data-checkout-region]');
  const comunaInput = root.querySelector<HTMLInputElement>('[data-checkout-comuna]');
  const direccionLabel = root.querySelector<HTMLElement>('[data-checkout-direccion-label]');
  const direccionInput = root.querySelector<HTMLInputElement>('[data-checkout-direccion]');
  const honeypotInput = root.querySelector<HTMLInputElement>('[data-checkout-honeypot]');
  const errorNombre = root.querySelector<HTMLElement>('[data-checkout-error="nombre"]');
  const errorCorreo = root.querySelector<HTMLElement>('[data-checkout-error="correo"]');
  const errorRegion = root.querySelector<HTMLElement>('[data-checkout-error="region"]');
  const errorComuna = root.querySelector<HTMLElement>('[data-checkout-error="comuna"]');
  const errorDireccion = root.querySelector<HTMLElement>('[data-checkout-error="direccion"]');
  const cancelBtn = root.querySelector<HTMLButtonElement>('[data-checkout-cancel]');
  const submitBtn = root.querySelector<HTMLButtonElement>('[data-checkout-submit]');
  const submitLabel = root.querySelector<HTMLElement>('[data-checkout-submit-label]');
  const folioBadge = root.querySelector<HTMLElement>('[data-checkout-folio]');
  const confirmDesc = root.querySelector<HTMLElement>('[data-checkout-confirm-desc]');
  const reopenWaLink = root.querySelector<HTMLAnchorElement>('[data-checkout-reopen-wa]');
  const copyMsgBtn = root.querySelector<HTMLButtonElement>('[data-checkout-copy]');
  const backToFormBtn = root.querySelector<HTMLButtonElement>('[data-checkout-back]');
  const confirmFinishBtn = root.querySelector<HTMLButtonElement>('[data-checkout-finish]');

  if (
    !overlay ||
    !closeBtn ||
    !stepForm ||
    !stepConfirm ||
    !summaryText ||
    !form ||
    !nombreInput ||
    !correoInput ||
    !regionSelect ||
    !comunaInput ||
    !direccionLabel ||
    !direccionInput ||
    !honeypotInput ||
    !errorNombre ||
    !errorCorreo ||
    !errorRegion ||
    !errorComuna ||
    !errorDireccion ||
    !cancelBtn ||
    !submitBtn ||
    !submitLabel ||
    !folioBadge ||
    !confirmDesc ||
    !reopenWaLink ||
    !copyMsgBtn ||
    !backToFormBtn ||
    !confirmFinishBtn
  ) {
    return null;
  }

  return {
    root,
    overlay,
    closeBtn,
    stepForm,
    stepConfirm,
    summaryText,
    form,
    nombreInput,
    correoInput,
    modalityButtons,
    regionSelect,
    comunaInput,
    direccionLabel,
    direccionInput,
    honeypotInput,
    errorNombre,
    errorCorreo,
    errorRegion,
    errorComuna,
    errorDireccion,
    cancelBtn,
    submitBtn,
    submitLabel,
    folioBadge,
    confirmDesc,
    reopenWaLink,
    copyMsgBtn,
    backToFormBtn,
    confirmFinishBtn,
  };
}

export function initCheckoutModal(): void {
  const dom = queryCheckoutDom();
  if (!dom || dom.root.dataset.initialized === 'true') return;
  dom.root.dataset.initialized = 'true';

  let isOpen = false;
  let isSubmitting = false;
  let modalidadEnvio: ShippingDestinationType = 'domicilio';
  let activeCart: CartStateDTO | null = null;
  let lastOrderResult: OrderResultDTO | null = null;
  let lastFocusedElement: HTMLElement | null = null;

  function applyModalityUI(next: ShippingDestinationType): void {
    modalidadEnvio = next;
    dom!.modalityButtons.forEach((btn) => {
      const val = btn.dataset.checkoutModality as ShippingDestinationType | undefined;
      const active = val === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    if (next === 'sucursal') {
      dom!.direccionLabel.textContent = 'Sucursal Blue Express *';
      dom!.direccionInput.placeholder = 'Ej. Sucursal Blue Express Calle Valparaíso 520';
    } else {
      dom!.direccionLabel.textContent = 'Dirección de tu domicilio *';
      dom!.direccionInput.placeholder = 'Ej. Av. España 1234, Depto 5B';
    }
  }

  function renderErrors(errors: CheckoutFormErrors): void {
    const fields: Array<{
      input: HTMLInputElement | HTMLSelectElement;
      errorEl: HTMLElement;
      message?: string;
    }> = [
      { input: dom!.nombreInput, errorEl: dom!.errorNombre, message: errors.nombre },
      { input: dom!.correoInput, errorEl: dom!.errorCorreo, message: errors.correo },
      { input: dom!.regionSelect, errorEl: dom!.errorRegion, message: errors.region },
      { input: dom!.comunaInput, errorEl: dom!.errorComuna, message: errors.comuna },
      { input: dom!.direccionInput, errorEl: dom!.errorDireccion, message: errors.direccion },
    ];

    fields.forEach(({ input, errorEl, message }) => {
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        errorEl.textContent = message;
        errorEl.hidden = false;
      } else {
        input.removeAttribute('aria-invalid');
        errorEl.textContent = '';
        errorEl.hidden = true;
      }
    });
  }

  function showStep(step: 'form' | 'confirm'): void {
    dom!.stepForm.hidden = step !== 'form';
    dom!.stepConfirm.hidden = step !== 'confirm';
  }

  function setSubmitting(next: boolean): void {
    isSubmitting = next;
    dom!.submitBtn.disabled = next;
    dom!.submitBtn.setAttribute('aria-busy', String(next));
    dom!.submitLabel.textContent = next
      ? 'Preparando pedido...'
      : 'Enviar pedido por WhatsApp';
  }

  function openModal(cart: CartStateDTO): void {
    activeCart = cart;
    lastOrderResult = null;
    isOpen = true;

    const bagsLabel = cart.totalItems === 1 ? '1 bolsa' : `${cart.totalItems} bolsas`;
    dom!.summaryText.textContent = `${bagsLabel} · ${formatClp(cart.totalClp)}`;

    renderErrors({});
    setSubmitting(false);
    applyModalityUI(modalidadEnvio);
    showStep('form');

    lastFocusedElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    dom!.root.classList.add('is-open');
    dom!.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('gm-checkout-scroll-lock');

    window.requestAnimationFrame(() => {
      dom!.nombreInput.focus();
    });
  }

  function closeModal(): void {
    if (!isOpen) return;
    isOpen = false;
    dom!.root.classList.remove('is-open');
    dom!.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('gm-checkout-scroll-lock');

    if (lastFocusedElement && document.contains(lastFocusedElement)) {
      lastFocusedElement.focus();
      lastFocusedElement = null;
    }
  }

  function showConfirmationStep(result: OrderResultDTO): void {
    lastOrderResult = result;

    if (result.folio) {
      dom!.folioBadge.textContent = `Pedido ${result.folio}`;
      dom!.folioBadge.hidden = false;
    } else {
      dom!.folioBadge.textContent = '';
      dom!.folioBadge.hidden = true;
    }

    const emailValue = dom!.correoInput.value.trim();
    dom!.confirmDesc.textContent =
      `Abrimos WhatsApp con tus datos de despacho y el detalle de tu pedido. ` +
      `Al confirmar el pago, te enviaremos el código de seguimiento Blue Express a ${emailValue} y a tu WhatsApp.`;

    dom!.reopenWaLink.href = result.whatsappUrl;
    dom!.copyMsgBtn.textContent = 'Copiar mensaje del pedido';
    showStep('confirm');

    window.requestAnimationFrame(() => {
      dom!.confirmFinishBtn.focus();
    });
  }

  dom.modalityButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.checkoutModality as ShippingDestinationType | undefined;
      if (val === 'domicilio' || val === 'sucursal') {
        applyModalityUI(val);
      }
    });
  });

  window.addEventListener('gomania:irACheckout', (event: Event) => {
    const customEvent = event as CustomEvent<CartStateDTO | undefined>;
    const cart = customEvent.detail ?? carritoStore.getState();
    if (!cart || cart.totalItems === 0) return;
    openModal(cart);
  });

  [
    { input: dom.nombreInput, errorEl: dom.errorNombre },
    { input: dom.correoInput, errorEl: dom.errorCorreo },
    { input: dom.regionSelect, errorEl: dom.errorRegion },
    { input: dom.comunaInput, errorEl: dom.errorComuna },
    { input: dom.direccionInput, errorEl: dom.errorDireccion },
  ].forEach(({ input, errorEl }) => {
    const clearEvent = input instanceof HTMLSelectElement ? 'change' : 'input';
    input.addEventListener(clearEvent, () => {
      if (input.getAttribute('aria-invalid') === 'true') {
        input.removeAttribute('aria-invalid');
        errorEl.textContent = '';
        errorEl.hidden = true;
      }
    });
  });

  dom.form.addEventListener('submit', async (event: SubmitEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    const cart = activeCart ?? carritoStore.getState();
    if (!cart || cart.totalItems === 0) {
      closeModal();
      return;
    }

    const validation = validateCheckoutForm({
      nombre: dom.nombreInput.value,
      correo: dom.correoInput.value,
      modalidadEnvio,
      region: dom.regionSelect.value,
      comuna: dom.comunaInput.value,
      direccion: dom.direccionInput.value,
      honeypot: dom.honeypotInput.value,
    });

    if (!validation.valid) {
      renderErrors(validation.errors);
      if (validation.errors.nombre) dom.nombreInput.focus();
      else if (validation.errors.correo) dom.correoInput.focus();
      else if (validation.errors.region) dom.regionSelect.focus();
      else if (validation.errors.comuna) dom.comunaInput.focus();
      else if (validation.errors.direccion) dom.direccionInput.focus();
      return;
    }

    renderErrors({});
    setSubmitting(true);

    try {
      const result = await submitWhatsAppOrder(validation.cleaned, cart);
      window.open(result.whatsappUrl, '_blank', 'noopener,noreferrer');
      showConfirmationStep(result);
    } finally {
      setSubmitting(false);
    }
  });

  dom.copyMsgBtn.addEventListener('click', async () => {
    if (!lastOrderResult) return;
    try {
      await navigator.clipboard.writeText(lastOrderResult.messageText);
      dom.copyMsgBtn.textContent = '¡Mensaje copiado!';
      window.setTimeout(() => {
        dom.copyMsgBtn.textContent = 'Copiar mensaje del pedido';
      }, 2400);
    } catch {
      dom.copyMsgBtn.textContent = 'No se pudo copiar automáticamente';
    }
  });

  dom.backToFormBtn.addEventListener('click', () => {
    showStep('form');
    window.requestAnimationFrame(() => dom.nombreInput.focus());
  });

  dom.confirmFinishBtn.addEventListener('click', () => {
    const folio = lastOrderResult?.folio ?? '';
    eventBus.emit('checkout:pedidoCompletado', { folio });
    dom.form.reset();
    applyModalityUI('domicilio');
    closeModal();
    showCandyToast({
      message: folio
        ? `¡Pedido ${folio} enviado! Revisa tu correo y WhatsApp para tu seguimiento.`
        : '¡Pedido enviado por WhatsApp! Revisa tu correo y WhatsApp para tu seguimiento.',
      tone: 'mint',
    });
  });

  dom.closeBtn.addEventListener('click', closeModal);
  dom.cancelBtn.addEventListener('click', closeModal);
  dom.overlay.addEventListener('click', closeModal);

  document.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      closeModal();
    }
  });
}
