/**
 * ============================================================================
 * QUÉ HACE:
 * Controlador de cliente (TypeScript nativo) del módulo `mix-builder` (Fase 2):
 * - Modo 1 (`individual-80g`): compra rápida multi-sabor de bolsitas de 80 g
 *   ($1.000 c/u) con cantidades por sabor, preview Doypack único en vivo y
 *   envío por lote (`mix:loteAgregadoAlCarrito`).
 * - Modo 2 (`mix-grande`): armado de bolsas Kraft (500 g a 3 kg) con perfil
 *   obligatorio (`Dulce / Ácido` o `Salado`), botón *"Sorpréndeme"* para
 *   llenar aleatoriamente y reparto equitativo en gramos.
 * - Barra fija inferior en móvil con hoja expansible (*bottom sheet*).
 * - Edición sin duplicar al recibir `carrito:editarItem`.
 *
 * QUÉ PUEDES EDITAR AQUÍ:
 * - `FEEDBACK_TIMEOUT_MS`: duración del estado visual breve al añadir al carrito.
 *
 * CON QUÉ MÓDULO CONECTA:
 * - Usa reglas puras desde `../logic/mix-rules`.
 * - Usa `productLookup` desde `../data/product-lookup.adapter`.
 * - Comunica con `catalogo` y `carrito` mediante `eventBus`.
 * ============================================================================
 */
import type { ProductDTO } from '../../../contracts/catalogo.contract';
import type {
  BagSizeId,
  BagTierDTO,
  BuilderMode,
  MixItemDTO,
  MixProfile,
} from '../../../contracts/mix-builder.contract';
import { BAG_TIERS, formatClp } from '../../../shared/config';
import { eventBus } from '../../../shared/event-bus';
import {
  burstButtonConfetti,
  showCandyToast,
  triggerSpringClass,
} from '../../../shared/motion-fx';
import {
  createFallbackProductFromMixFlavor,
  productLookup,
} from '../data/product-lookup.adapter';
import {
  MIX_PROFILE_LABELS,
  buildMixContextDTO,
  buildMixItemDTO,
  calculateEquitableGramsPerFlavor,
  distributeGramsEquitably,
  findMixStockIssues,
  getBagTierById,
  getMax80gQuantityForProduct,
  isDoypackTier,
  pickSurpriseFlavors,
  reconcileFlavorsForChange,
  requiresProfileSelection,
  validateFlavorAddition,
  validateMixForCart,
} from '../logic/mix-rules';

const FEEDBACK_TIMEOUT_MS = 2200;

const FALLBACK_IMAGE_SVG =
  'data:image/svg+xml;charset=UTF-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none">' +
      '<rect width="120" height="120" rx="24" fill="#FFF0F5"/>' +
      '<circle cx="60" cy="58" r="32" fill="#F95377" fill-opacity="0.16"/>' +
      '<text x="60" y="64" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="22" fill="#C2224B">A</text>' +
    '</svg>'
  );

type AlertKind = 'error' | 'warn' | 'success' | 'info';

interface Quick80gEntry {
  product: ProductDTO;
  quantity: number;
}

interface MixBuilderState {
  mode: BuilderMode;
  tier: BagTierDTO;
  lastLargeTierId: BagSizeId;
  profile: MixProfile | null;
  selectedFlavors: ProductDTO[];
  quick80g: Map<string, Quick80gEntry>;
  preview80gProductId: string | null;
  editingUid: string | null;
  alert: { kind: AlertKind; message: string } | null;
  justSubmitted: boolean;
  mobileSheetOpen: boolean;
}

function createCloseIconSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M18 6 6 18M6 6l12 12');
  svg.appendChild(path);
  return svg;
}

export function initMixBuilderSection(): void {
  const root = document.getElementById('mix-builder-module');
  if (!root || root.dataset.initialized === 'true') return;
  root.dataset.initialized = 'true';

  // Pestañas de modo y controles de Mix Grande
  const modeTabsWrap = root.querySelector<HTMLElement>('[data-mb-mode-tabs]');
  const modeTabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mb-mode]'));
  const mixControlsWrap = root.querySelector<HTMLElement>('[data-mb-mix-controls]');
  const tierButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mb-tier]'));
  const profileStep = root.querySelector<HTMLElement>('[data-mb-profile-step]');
  const profileButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mb-profile]'));
  const profileHint = root.querySelector<HTMLElement>('[data-mb-profile-hint]');

  // Modo edición y alertas
  const editBanner = root.querySelector<HTMLElement>('[data-mb-edit-banner]');
  const cancelEditBtn = root.querySelector<HTMLButtonElement>('[data-mb-cancel-edit]');
  const alertBox = root.querySelector<HTMLElement>('[data-mb-alert]');
  const alertText = root.querySelector<HTMLElement>('[data-mb-alert-text]');
  const alertCloseBtn = root.querySelector<HTMLButtonElement>('[data-mb-alert-close]');

  // Vista Doypack (80 g)
  const doypackView = root.querySelector<HTMLElement>('[data-mb-doypack-view]');
  const doypackPouch = root.querySelector<HTMLElement>('[data-mb-doypack-pouch]');
  const doypackStickerSlot = root.querySelector<HTMLElement>('[data-mb-doypack-sticker-slot]');
  const doypackProductImg = root.querySelector<HTMLImageElement>('[data-mb-doypack-product]');
  const doypackEmpty = root.querySelector<HTMLElement>('[data-mb-doypack-empty]');
  const doypackStickerImg = root.querySelector<HTMLImageElement>('[data-mb-doypack-sticker]');
  const doypackStickerEmpty = root.querySelector<HTMLElement>('[data-mb-doypack-sticker-empty]');
  const doypackName = root.querySelector<HTMLElement>('[data-mb-doypack-name]');
  const doypackHint = root.querySelector<HTMLElement>('[data-mb-doypack-hint]');
  const doypackTotal = root.querySelector<HTMLElement>('[data-mb-doypack-total]');
  const doypackQuickList = root.querySelector<HTMLUListElement>('[data-mb-doypack-list]');
  const doypackClearBtn = root.querySelector<HTMLButtonElement>('[data-mb-doypack-clear]');

  // Vista Kraft (500 g a 3 kg)
  const kraftView = root.querySelector<HTMLElement>('[data-mb-kraft-view]');
  const kraftSvg = root.querySelector<SVGElement>('[data-mb-kraft-svg]');
  const kraftWeightText = root.querySelector<SVGTextElement>('[data-mb-kraft-weight]');
  const kraftTierBadge = root.querySelector<HTMLElement>('[data-mb-kraft-tier-badge]');
  const kraftProfileBadge = root.querySelector<HTMLElement>('[data-mb-kraft-profile-badge]');
  const kraftPrice = root.querySelector<HTMLElement>('[data-mb-kraft-price]');
  const kraftProgressText = root.querySelector<HTMLElement>('[data-mb-kraft-progress-text]');
  const kraftGramsText = root.querySelector<HTMLElement>('[data-mb-kraft-grams-text]');
  const kraftProgressFill = root.querySelector<HTMLElement>('[data-mb-kraft-progress-fill]');
  const surpriseBtn = root.querySelector<HTMLButtonElement>('[data-mb-surprise]');
  const surpriseLabel = root.querySelector<HTMLElement>('[data-mb-surprise-label]');
  const chipsEmpty = root.querySelector<HTMLElement>('[data-mb-chips-empty]');
  const chipsList = root.querySelector<HTMLUListElement>('[data-mb-chips-list]');
  const clearAllBtn = root.querySelector<HTMLButtonElement>('[data-mb-clear-all]');

  // Acciones principales y barra/sheet móvil
  const mainCtaBtn = root.querySelector<HTMLButtonElement>('[data-mb-submit]');
  const mainCtaText = root.querySelector<HTMLElement>('[data-mb-submit-text]');
  const mainCtaHint = root.querySelector<HTMLElement>('[data-mb-submit-hint]');
  const mobileBar = root.querySelector<HTMLElement>('[data-mb-mobile-bar]');
  const mobileToggleBtn = root.querySelector<HTMLButtonElement>('[data-mb-mobile-toggle]');
  const mobileTitle = root.querySelector<HTMLElement>('[data-mb-mobile-title]');
  const mobileProgress = root.querySelector<HTMLElement>('[data-mb-mobile-progress]');
  const mobileSubmitBtn = root.querySelector<HTMLButtonElement>('[data-mb-mobile-submit]');
  const mobileSubmitText = root.querySelector<HTMLElement>('[data-mb-mobile-submit-text]');
  const mobileSheet = root.querySelector<HTMLElement>('[data-mb-mobile-sheet]');
  const mobileSheetTitle = root.querySelector<HTMLElement>('[data-mb-sheet-title]');
  const mobileSheetList = root.querySelector<HTMLUListElement>('[data-mb-sheet-list]');
  const mobileSheetEmpty = root.querySelector<HTMLElement>('[data-mb-sheet-empty]');
  const mobileSheetClose = root.querySelector<HTMLButtonElement>('[data-mb-sheet-close]');

  let submitFeedbackTimer: number | null = null;

  const state: MixBuilderState = {
    mode: 'individual-80g',
    tier: getBagTierById('80g'),
    lastLargeTierId: '500g',
    profile: 'libre',
    selectedFlavors: [],
    quick80g: new Map<string, Quick80gEntry>(),
    preview80gProductId: null,
    editingUid: null,
    alert: null,
    justSubmitted: false,
    mobileSheetOpen: false,
  };

  function getQuick80gTotals(): { totalBags: number; totalClp: number; entries: Quick80gEntry[] } {
    const entries = Array.from(state.quick80g.values()).filter((e) => e.quantity > 0);
    const totalBags = entries.reduce((sum, e) => sum + e.quantity, 0);
    const unitPrice = getBagTierById('80g').priceClp;
    return {
      totalBags,
      totalClp: totalBags * unitPrice,
      entries,
    };
  }

  function getQuickQuantitiesMap(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, entry] of state.quick80g.entries()) {
      if (entry.quantity > 0) out[id] = entry.quantity;
    }
    return out;
  }

  function emitMixContext(): void {
    const is80gBatch = state.mode === 'individual-80g' && state.editingUid === null;
    const context = buildMixContextDTO(
      state.tier,
      state.profile,
      is80gBatch ? [] : state.selectedFlavors,
      {
        mode: state.mode,
        quickQuantities: is80gBatch ? getQuickQuantitiesMap() : undefined,
      }
    );
    eventBus.emit('mix:contextoActualizado', context);
  }

  function setAlert(kind: AlertKind, message: string): void {
    state.alert = { kind, message };
    renderAlert();
  }

  function clearAlert(): void {
    state.alert = null;
    renderAlert();
  }

  function renderAlert(): void {
    if (!alertBox || !alertText) return;
    if (!state.alert) {
      alertBox.hidden = true;
      alertBox.className = 'gm-mb-alert';
      return;
    }
    alertBox.hidden = false;
    alertBox.className = `gm-mb-alert gm-mb-alert--${state.alert.kind}`;
    alertText.textContent = state.alert.message;
  }

  function renderEditBanner(): void {
    if (!editBanner) return;
    editBanner.hidden = state.editingUid === null;
  }

  function renderModeTabs(): void {
    if (modeTabsWrap) {
      modeTabsWrap.dataset.activeMode = state.mode;
    }

    for (const tab of modeTabs) {
      const tabMode = tab.dataset.mbMode as BuilderMode | undefined;
      const isActive = tabMode === state.mode;
      tab.classList.toggle('is-active', isActive);
      tab.setAttribute('aria-selected', String(isActive));
    }

    if (mixControlsWrap) {
      const isMix = state.mode === 'mix-grande';
      mixControlsWrap.classList.toggle('is-open', isMix);
      mixControlsWrap.setAttribute('aria-hidden', String(!isMix));
    }
  }

  function renderTierSelector(): void {
    for (const btn of tierButtons) {
      const tierId = btn.dataset.mbTier as BagSizeId | undefined;
      const isActive = tierId === state.tier.id;
      btn.classList.toggle('gm-mb-tier-btn--active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  function renderProfileSelector(): void {
    if (!profileStep) return;
    const needsProfile = state.mode === 'mix-grande' && requiresProfileSelection(state.tier);
    if (!needsProfile) return;

    const missingProfile = state.profile !== 'dulce-acido' && state.profile !== 'salado';
    profileStep.classList.toggle('gm-mb-profile-step--pending', missingProfile);

    for (const btn of profileButtons) {
      const profileVal = btn.dataset.mbProfile as MixProfile | undefined;
      const isActive = state.profile === profileVal;
      btn.classList.toggle('gm-mb-profile-btn--active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }

    if (profileHint) {
      if (missingProfile) {
        profileHint.textContent = 'Elige primero si tu bolsa será Dulce / Ácido o Salado.';
      } else if (state.profile === 'dulce-acido') {
        profileHint.textContent = 'Activo: gomitas dulces, ácidas y maní dulce.';
      } else {
        profileHint.textContent = 'Activo: solo sabores de maní salado.';
      }
    }
  }

  function renderDoypackView(): void {
    if (!doypackView) return;
    const isIndividual = state.mode === 'individual-80g';
    doypackView.hidden = !isIndividual;
    if (!isIndividual) return;

    const isEditingSingle = state.editingUid !== null;
    const { totalBags, totalClp, entries } = getQuick80gTotals();

    let previewProduct: ProductDTO | null = null;
    if (isEditingSingle) {
      previewProduct = state.selectedFlavors[0] ?? null;
    } else if (state.preview80gProductId && state.quick80g.has(state.preview80gProductId)) {
      previewProduct = state.quick80g.get(state.preview80gProductId)?.product ?? null;
    } else if (entries.length > 0) {
      previewProduct = entries[entries.length - 1].product;
    }

    // Actualiza imagen de ventana y calcomanía del Doypack único
    if (!previewProduct) {
      if (doypackProductImg) {
        doypackProductImg.hidden = true;
        doypackProductImg.removeAttribute('src');
      }
      if (doypackEmpty) doypackEmpty.hidden = false;
      if (doypackStickerImg) {
        doypackStickerImg.hidden = true;
        doypackStickerImg.removeAttribute('src');
      }
      if (doypackStickerEmpty) doypackStickerEmpty.hidden = false;
    } else {
      if (doypackProductImg) {
        doypackProductImg.hidden = false;
        doypackProductImg.alt = `Vista previa de ${previewProduct.nombre} en bolsita 80 g`;
        doypackProductImg.onerror = () => {
          doypackProductImg.onerror = null;
          doypackProductImg.src = FALLBACK_IMAGE_SVG;
        };
        doypackProductImg.src =
          previewProduct.imgProducto || previewProduct.imgCalcomania || FALLBACK_IMAGE_SVG;
      }
      if (doypackEmpty) doypackEmpty.hidden = true;

      if (doypackStickerImg) {
        doypackStickerImg.hidden = false;
        doypackStickerImg.alt = `Calcomanía ${previewProduct.nombre}`;
        doypackStickerImg.onerror = () => {
          doypackStickerImg.onerror = null;
          doypackStickerImg.src = FALLBACK_IMAGE_SVG;
        };
        doypackStickerImg.src = previewProduct.imgCalcomania || FALLBACK_IMAGE_SVG;
      }
      if (doypackStickerEmpty) doypackStickerEmpty.hidden = true;
    }

    // Textos y lista acumulada de bolsitas 80 g
    if (isEditingSingle) {
      if (doypackTotal) doypackTotal.textContent = formatClp(getBagTierById('80g').priceClp);
      if (doypackName) {
        doypackName.textContent = previewProduct
          ? previewProduct.nombre
          : 'Elige el nuevo sabor (80 g)';
      }
      if (doypackHint) {
        doypackHint.textContent = previewProduct
          ? 'Bolsita individual de 80 g lista para guardar cambios.'
          : 'Toca un sabor en el catálogo para actualizar esta bolsita.';
      }
      if (doypackQuickList) {
        doypackQuickList.hidden = true;
        doypackQuickList.innerHTML = '';
      }
      if (doypackClearBtn) doypackClearBtn.hidden = !previewProduct;
      return;
    }

    if (doypackTotal) {
      doypackTotal.textContent = totalBags > 0 ? formatClp(totalClp) : '$1.000 c/u';
    }

    if (totalBags === 0) {
      if (doypackName) doypackName.textContent = 'Suma tus bolsitas en el catálogo';
      if (doypackHint) {
        doypackHint.textContent =
          'Cada bolsita trae 1 sabor (80 g). Usa + / − en varios sabores y agrégalos juntos.';
      }
      if (doypackQuickList) {
        doypackQuickList.hidden = true;
        doypackQuickList.innerHTML = '';
      }
      if (doypackClearBtn) doypackClearBtn.hidden = true;
      return;
    }

    if (doypackName) {
      doypackName.textContent =
        totalBags === 1
          ? `1 bolsita: ${entries[0].product.nombre}`
          : `${totalBags} bolsitas de 80 g seleccionadas`;
    }
    if (doypackHint) {
      doypackHint.textContent = previewProduct
        ? `Viendo empaque de: ${previewProduct.nombre}`
        : 'Listas para sumar a tu carrito.';
    }

    if (doypackQuickList) {
      doypackQuickList.hidden = false;
      doypackQuickList.innerHTML = '';
      const frag = document.createDocumentFragment();

      for (const entry of entries) {
        const li = document.createElement('li');
        li.className = 'gm-doypack-quick-item';

        const left = document.createElement('div');
        left.className = 'gm-doypack-quick-left';

        const qtyBadge = document.createElement('span');
        qtyBadge.className = 'gm-doypack-quick-qty gm-tabular-nums';
        qtyBadge.textContent = `${entry.quantity}×`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'gm-doypack-quick-name';
        nameSpan.textContent = entry.product.nombre;

        left.append(qtyBadge, nameSpan);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'gm-doypack-quick-remove';
        removeBtn.setAttribute('aria-label', `Quitar ${entry.product.nombre}`);
        removeBtn.appendChild(createCloseIconSvg());
        removeBtn.addEventListener('click', () => {
          state.quick80g.delete(entry.product.id);
          if (state.preview80gProductId === entry.product.id) {
            state.preview80gProductId = null;
          }
          clearAlert();
          renderAll(true);
        });

        li.append(left, removeBtn);
        frag.appendChild(li);
      }
      doypackQuickList.appendChild(frag);
    }

    if (doypackClearBtn) doypackClearBtn.hidden = false;
  }

  function renderKraftView(): void {
    if (!kraftView) return;
    const isKraft = state.mode === 'mix-grande';
    kraftView.hidden = !isKraft;
    if (!isKraft) return;

    const count = state.selectedFlavors.length;
    const max = state.tier.maxFlavors;
    const equitableBase = calculateEquitableGramsPerFlavor(state.tier.grams, count);
    const distribution = distributeGramsEquitably(state.tier.grams, count);
    const stockIssues = findMixStockIssues(state.tier, state.selectedFlavors);
    const stockIssueIds = new Set(stockIssues.map((issue) => issue.productId));

    if (kraftWeightText) kraftWeightText.textContent = state.tier.label;
    if (kraftTierBadge) kraftTierBadge.textContent = `Bolsa Kraft ${state.tier.label}`;
    if (kraftPrice) kraftPrice.textContent = formatClp(state.tier.priceClp);

    if (kraftProfileBadge) {
      if (state.profile === 'dulce-acido' || state.profile === 'salado') {
        kraftProfileBadge.textContent = MIX_PROFILE_LABELS[state.profile];
      } else {
        kraftProfileBadge.textContent = 'Perfil pendiente';
      }
    }

    if (kraftProgressText) {
      kraftProgressText.textContent = `${count}/${max} sabores elegidos`;
    }
    if (kraftGramsText) {
      if (count === 0) {
        kraftGramsText.textContent = `Elige entre 1 y ${max}`;
      } else {
        const hasRemainder = state.tier.grams % count !== 0;
        kraftGramsText.textContent = hasRemainder
          ? `~${equitableBase} g c/u`
          : `${equitableBase} g c/u`;
      }
    }
    if (kraftProgressFill) {
      const pct = Math.min(100, Math.round((count / Math.max(1, max)) * 100));
      kraftProgressFill.style.width = `${pct}%`;
      kraftProgressFill.classList.toggle('is-complete', count >= max && count > 0);
    }

    if (surpriseLabel) {
      surpriseLabel.textContent =
        count >= max
          ? 'Otro mix sorpresa'
          : count > 0
            ? 'Completar con sabores sorpresa'
            : 'Sorpréndeme con un mix';
    }

    if (chipsEmpty && chipsList) {
      if (count === 0) {
        chipsEmpty.hidden = false;
        chipsList.hidden = true;
        chipsList.innerHTML = '';
      } else {
        chipsEmpty.hidden = true;
        chipsList.hidden = false;
        chipsList.innerHTML = '';

        const fragment = document.createDocumentFragment();
        state.selectedFlavors.forEach((flavor, idx) => {
          const grams = distribution[idx] ?? equitableBase;
          const hasStockIssue = stockIssueIds.has(flavor.id);

          const li = document.createElement('li');
          li.className = hasStockIssue
            ? 'gm-kraft-chip gm-kraft-chip--warn'
            : 'gm-kraft-chip';

          const thumb = document.createElement('img');
          thumb.className = 'gm-kraft-chip-img';
          thumb.src = flavor.imgCalcomania || FALLBACK_IMAGE_SVG;
          thumb.alt = '';
          thumb.width = 24;
          thumb.height = 24;
          thumb.onerror = () => {
            thumb.onerror = null;
            thumb.src = FALLBACK_IMAGE_SVG;
          };

          const textWrap = document.createElement('div');
          textWrap.className = 'gm-kraft-chip-text';

          const nameSpan = document.createElement('span');
          nameSpan.className = 'gm-kraft-chip-name';
          nameSpan.textContent = flavor.nombre;

          const gramsSpan = document.createElement('span');
          gramsSpan.className = 'gm-kraft-chip-grams';
          gramsSpan.textContent = `${grams} g`;

          textWrap.append(nameSpan, gramsSpan);

          const removeBtn = document.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'gm-kraft-chip-remove';
          removeBtn.setAttribute('aria-label', `Quitar ${flavor.nombre} de la bolsa`);
          removeBtn.appendChild(createCloseIconSvg());
          removeBtn.addEventListener('click', () => {
            removeFlavorById(flavor.id);
          });

          li.append(thumb, textWrap, removeBtn);
          fragment.appendChild(li);
        });

        chipsList.appendChild(fragment);
      }
    }

    if (clearAllBtn) {
      clearAllBtn.hidden = count === 0;
    }
  }

  function renderMobileSheet(): void {
    if (!mobileSheet || !mobileSheetList || !mobileSheetEmpty || !mobileToggleBtn) return;

    mobileSheet.classList.toggle('is-open', state.mobileSheetOpen);
    mobileSheet.setAttribute('aria-hidden', String(!state.mobileSheetOpen));
    mobileToggleBtn.setAttribute('aria-expanded', String(state.mobileSheetOpen));

    const is80gBatch = state.mode === 'individual-80g' && state.editingUid === null;
    mobileSheetList.innerHTML = '';

    if (is80gBatch) {
      const { entries, totalBags } = getQuick80gTotals();
      if (mobileSheetTitle) {
        mobileSheetTitle.textContent = `Bolsitas de 80 g (${totalBags})`;
      }
      mobileSheetEmpty.hidden = entries.length > 0;
      const frag = document.createDocumentFragment();
      for (const entry of entries) {
        const li = document.createElement('li');
        li.className = 'gm-doypack-quick-item';
        const left = document.createElement('div');
        left.className = 'gm-doypack-quick-left';
        const q = document.createElement('span');
        q.className = 'gm-doypack-quick-qty gm-tabular-nums';
        q.textContent = `${entry.quantity}×`;
        const n = document.createElement('span');
        n.className = 'gm-doypack-quick-name';
        n.textContent = entry.product.nombre;
        left.append(q, n);

        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'gm-doypack-quick-remove';
        rm.setAttribute('aria-label', `Quitar ${entry.product.nombre}`);
        rm.appendChild(createCloseIconSvg());
        rm.addEventListener('click', () => {
          state.quick80g.delete(entry.product.id);
          renderAll(true);
        });
        li.append(left, rm);
        frag.appendChild(li);
      }
      mobileSheetList.appendChild(frag);
      return;
    }

    if (mobileSheetTitle) {
      mobileSheetTitle.textContent = `Bolsa ${state.tier.label} (${state.selectedFlavors.length}/${state.tier.maxFlavors})`;
    }
    mobileSheetEmpty.hidden = state.selectedFlavors.length > 0;
    const dist = distributeGramsEquitably(state.tier.grams, state.selectedFlavors.length);
    const frag = document.createDocumentFragment();
    state.selectedFlavors.forEach((flavor, idx) => {
      const li = document.createElement('li');
      li.className = 'gm-doypack-quick-item';
      const left = document.createElement('div');
      left.className = 'gm-doypack-quick-left';
      const g = document.createElement('span');
      g.className = 'gm-doypack-quick-qty gm-tabular-nums';
      g.textContent = `${dist[idx] ?? 0}g`;
      const n = document.createElement('span');
      n.className = 'gm-doypack-quick-name';
      n.textContent = flavor.nombre;
      left.append(g, n);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'gm-doypack-quick-remove';
      rm.setAttribute('aria-label', `Quitar ${flavor.nombre}`);
      rm.appendChild(createCloseIconSvg());
      rm.addEventListener('click', () => removeFlavorById(flavor.id));
      li.append(left, rm);
      frag.appendChild(li);
    });
    mobileSheetList.appendChild(frag);
  }

  function renderActionBars(): void {
    const is80gBatch = state.mode === 'individual-80g' && state.editingUid === null;

    if (is80gBatch) {
      const { totalBags, totalClp } = getQuick80gTotals();
      const canSubmit = totalBags > 0;

      let ctaLabel = 'Añadir bolsitas al carrito';
      if (state.justSubmitted) {
        ctaLabel = '¡Agregadas al carrito!';
      } else if (totalBags === 1) {
        ctaLabel = `Añadir 1 bolsita (${formatClp(totalClp)})`;
      } else if (totalBags > 1) {
        ctaLabel = `Añadir ${totalBags} bolsitas (${formatClp(totalClp)})`;
      }

      if (mainCtaBtn && mainCtaText) {
        mainCtaBtn.disabled = !canSubmit;
        mainCtaBtn.setAttribute('aria-disabled', String(!canSubmit));
        mainCtaBtn.classList.toggle('gm-mb-submit--confirmed', state.justSubmitted);
        mainCtaText.textContent = ctaLabel;
      }

      if (mainCtaHint) {
        if (state.justSubmitted) {
          mainCtaHint.textContent = '¡Listo! Puedes seguir sumando más sabores o ir al carrito.';
          mainCtaHint.dataset.state = 'success';
        } else if (!canSubmit) {
          mainCtaHint.textContent = 'Usa + en cualquier sabor del catálogo para sumar bolsitas de 80 g.';
          mainCtaHint.dataset.state = 'muted';
        } else {
          mainCtaHint.textContent = 'Listas para agregar todas juntas a tu carrito.';
          mainCtaHint.dataset.state = 'ready';
        }
      }

      if (mobileBar && mobileTitle && mobileProgress && mobileSubmitBtn && mobileSubmitText) {
        mobileBar.classList.toggle('is-ready', canSubmit);
        mobileTitle.textContent = `Bolsitas 80 g · ${formatClp(totalClp)}`;
        mobileProgress.textContent =
          totalBags === 0
            ? '0 bolsitas · Toca + en tus sabores'
            : totalBags === 1
              ? '1 bolsita lista · Toca para ver detalle'
              : `${totalBags} bolsitas listas · Toca para ver detalle`;
        mobileSubmitBtn.disabled = !canSubmit;
        mobileSubmitBtn.setAttribute('aria-disabled', String(!canSubmit));
        mobileSubmitText.textContent = state.justSubmitted ? '¡Listo!' : 'Añadir';
      }

      renderMobileSheet();
      return;
    }

    // Flujo de Mix Grande (500 g–3 kg) o edición individual de 80 g
    const validation = validateMixForCart({
      tier: state.tier,
      profile: state.profile,
      selectedFlavors: state.selectedFlavors,
    });

    const priceLabel = formatClp(state.tier.priceClp);
    const count = state.selectedFlavors.length;
    const max = state.tier.maxFlavors;
    const equitableGrams = calculateEquitableGramsPerFlavor(state.tier.grams, count);

    let ctaLabel = `Añadir al carrito (${priceLabel})`;
    if (state.justSubmitted) {
      ctaLabel = state.editingUid ? '¡Cambios guardados!' : '¡Agregado al carrito!';
    } else if (state.editingUid) {
      ctaLabel = `Guardar cambios (${priceLabel})`;
    }

    if (mainCtaBtn && mainCtaText) {
      mainCtaBtn.disabled = !validation.canSubmit;
      mainCtaBtn.setAttribute('aria-disabled', String(!validation.canSubmit));
      mainCtaBtn.classList.toggle('gm-mb-submit--confirmed', state.justSubmitted);
      mainCtaText.textContent = ctaLabel;
    }

    if (mainCtaHint) {
      if (state.justSubmitted) {
        mainCtaHint.textContent = 'Puedes armar otra bolsa o revisar tu carrito.';
        mainCtaHint.dataset.state = 'success';
      } else if (!validation.canSubmit && validation.reason) {
        mainCtaHint.textContent = validation.reason;
        mainCtaHint.dataset.state = validation.stockIssues.length > 0 ? 'error' : 'muted';
      } else {
        mainCtaHint.textContent =
          state.tier.id === '80g'
            ? 'Bolsita lista para guardar cambios.'
            : `Lista para añadir (${count}/${max} sabores · ${equitableGrams} g c/u).`;
        mainCtaHint.dataset.state = 'ready';
      }
    }

    if (mobileBar && mobileTitle && mobileProgress && mobileSubmitBtn && mobileSubmitText) {
      mobileBar.classList.toggle('is-ready', validation.canSubmit);
      mobileTitle.textContent = `${state.tier.label} · ${priceLabel}`;

      if (requiresProfileSelection(state.tier) && (!state.profile || state.profile === 'libre')) {
        mobileProgress.textContent = 'Elige Mix Dulce/Ácido o Salado';
      } else if (count === 0) {
        mobileProgress.textContent = `0/${max} sabores · Toca sabores en el catálogo`;
      } else {
        mobileProgress.textContent = `${count}/${max} sabores · Toca para ver detalle`;
      }

      mobileSubmitBtn.disabled = !validation.canSubmit;
      mobileSubmitBtn.setAttribute('aria-disabled', String(!validation.canSubmit));
      mobileSubmitText.textContent = state.justSubmitted
        ? '¡Listo!'
        : state.editingUid
          ? 'Guardar'
          : 'Añadir';
    }

    renderMobileSheet();
  }

  function renderAll(shouldEmitContext = true): void {
    renderEditBanner();
    renderModeTabs();
    renderTierSelector();
    renderProfileSelector();
    renderDoypackView();
    renderKraftView();
    renderActionBars();
    renderAlert();

    if (shouldEmitContext) {
      emitMixContext();
    }
  }

  function switchMode(nextMode: BuilderMode): void {
    if (state.mode === nextMode) return;
    state.mode = nextMode;
    state.editingUid = null;
    state.justSubmitted = false;
    state.mobileSheetOpen = false;
    clearAlert();

    if (nextMode === 'individual-80g') {
      state.tier = getBagTierById('80g');
      state.profile = 'libre';
    } else {
      state.tier = getBagTierById(state.lastLargeTierId);
      if (state.profile !== 'dulce-acido' && state.profile !== 'salado') {
        state.profile = 'dulce-acido';
      }
      const reconciled = reconcileFlavorsForChange({
        selectedFlavors: state.selectedFlavors,
        targetTier: state.tier,
        targetProfile: state.profile,
      });
      state.selectedFlavors = reconciled.kept;
    }

    renderAll(true);
  }

  function selectTier(tierId: BagSizeId): void {
    if (tierId === '80g') {
      switchMode('individual-80g');
      return;
    }

    const nextTier = getBagTierById(tierId);
    state.lastLargeTierId = nextTier.id;
    state.mode = 'mix-grande';
    state.tier = nextTier;
    state.justSubmitted = false;
    clearAlert();

    if (state.profile !== 'dulce-acido' && state.profile !== 'salado') {
      state.profile = 'dulce-acido';
    }

    const reconciled = reconcileFlavorsForChange({
      selectedFlavors: state.selectedFlavors,
      targetTier: nextTier,
      targetProfile: state.profile,
    });
    state.selectedFlavors = reconciled.kept;

    if (reconciled.trimmedByLimitCount > 0) {
      setAlert(
        'warn',
        `Ajustamos tu selección a los primeros ${nextTier.maxFlavors} sabores permitidos en ${nextTier.label}.`
      );
    }

    renderAll(true);
  }

  function selectProfile(profile: MixProfile): void {
    if (state.mode !== 'mix-grande') return;
    if (state.profile === profile) return;

    state.profile = profile;
    state.justSubmitted = false;
    clearAlert();

    const reconciled = reconcileFlavorsForChange({
      selectedFlavors: state.selectedFlavors,
      targetTier: state.tier,
      targetProfile: profile,
    });
    state.selectedFlavors = reconciled.kept;

    if (reconciled.removedIncompatibleCount > 0) {
      setAlert(
        'info',
        `Cambiaste a ${MIX_PROFILE_LABELS[profile]} y quitamos ${reconciled.removedIncompatibleCount} sabor(es) incompatible(s).`
      );
    }

    renderAll(true);
  }

  function removeFlavorById(productId: string): void {
    state.selectedFlavors = state.selectedFlavors.filter((item) => item.id !== productId);
    state.justSubmitted = false;
    clearAlert();
    renderAll(true);
  }

  function clearSelectedFlavors(): void {
    if (state.mode === 'individual-80g' && state.editingUid === null) {
      state.quick80g.clear();
      state.preview80gProductId = null;
    } else {
      state.selectedFlavors = [];
    }
    state.justSubmitted = false;
    clearAlert();
    renderAll(true);
  }

  function cancelEditMode(): void {
    state.editingUid = null;
    state.selectedFlavors = [];
    state.mode = 'individual-80g';
    state.tier = getBagTierById('80g');
    state.profile = 'libre';
    state.justSubmitted = false;
    clearAlert();
    renderAll(true);
  }

  async function handleQuick80gQuantityChange(
    productId: string,
    delta: 1 | -1
  ): Promise<void> {
    if (state.mode !== 'individual-80g') {
      switchMode('individual-80g');
    }

    state.justSubmitted = false;

    if (state.editingUid !== null) {
      if (delta > 0) {
        await handleCatalogFlavorSelected(productId);
      } else {
        removeFlavorById(productId);
      }
      return;
    }

    const candidate = await productLookup.getById(productId);
    if (!candidate) return;

    const current = state.quick80g.get(productId)?.quantity ?? 0;
    const maxQty = getMax80gQuantityForProduct(candidate);

    if (delta > 0) {
      if (maxQty <= 0) {
        setAlert('error', `${candidate.nombre} está agotado por el momento.`);
        return;
      }
      if (current >= maxQty) {
        setAlert(
          'warn',
          `Alcanzaste el máximo disponible hoy para ${candidate.nombre} (${maxQty} bolsitas).`
        );
        return;
      }
      state.quick80g.set(productId, { product: candidate, quantity: current + 1 });
      state.preview80gProductId = productId;
      clearAlert();
      renderAll(true);
      triggerSpringClass(doypackPouch, 'gm-spring-pop');
      triggerSpringClass(doypackStickerSlot, 'gm-spring-pop');
    } else {
      const next = current - 1;
      if (next <= 0) {
        state.quick80g.delete(productId);
        if (state.preview80gProductId === productId) {
          state.preview80gProductId = null;
        }
      } else {
        state.quick80g.set(productId, { product: candidate, quantity: next });
        state.preview80gProductId = productId;
      }
      clearAlert();
      renderAll(true);
    }
  }

  async function handleCatalogFlavorSelected(productId: string): Promise<void> {
    state.justSubmitted = false;

    // En modo 80 g rápido (sin edición), tocar un sabor suma +1 bolsita
    if (state.mode === 'individual-80g' && state.editingUid === null) {
      await handleQuick80gQuantityChange(productId, 1);
      return;
    }

    const candidate = await productLookup.getById(productId);
    if (!candidate) {
      setAlert('error', 'No pudimos encontrar ese sabor en el inventario.');
      return;
    }

    // En edición individual de 80 g, reemplaza limpiamente el sabor elegido
    if (state.mode === 'individual-80g' && state.editingUid !== null) {
      if (!candidate.activo || candidate.stockGramos < 80) {
        setAlert('error', `${candidate.nombre} está agotado por el momento.`);
        return;
      }
      state.selectedFlavors = [candidate];
      clearAlert();
      renderAll(true);
      triggerSpringClass(doypackPouch, 'gm-spring-pop');
      return;
    }

    const check = validateFlavorAddition({
      tier: state.tier,
      profile: state.profile,
      selectedFlavors: state.selectedFlavors,
      candidate,
    });

    if (!check.ok) {
      setAlert('error', check.message ?? 'No se pudo agregar este sabor.');
      if (check.code === 'PROFILE_REQUIRED' && profileStep) {
        profileStep.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    state.selectedFlavors = [...state.selectedFlavors, candidate];

    const stockIssues = findMixStockIssues(state.tier, state.selectedFlavors);
    if (stockIssues.length > 0) {
      const issue = stockIssues[0];
      setAlert(
        'warn',
        `Agregamos ${candidate.nombre}. Suma otro sabor para repartir mejor el peso disponible de ${issue.nombre}.`
      );
    } else {
      clearAlert();
    }

    renderAll(true);
    triggerSpringClass(kraftSvg, 'gm-spring-pop');
  }

  async function handleSurpriseMix(): Promise<void> {
    if (state.mode !== 'mix-grande') return;

    const targetProfile: MixProfile =
      state.profile === 'salado' ? 'salado' : 'dulce-acido';
    state.profile = targetProfile;

    const allProducts = await productLookup.getAll();
    const picked = pickSurpriseFlavors({
      allProducts,
      tier: state.tier,
      profile: targetProfile,
      existingFlavors: state.selectedFlavors,
    });

    if (picked.length === 0) {
      setAlert(
        'warn',
        `No encontramos suficientes sabores disponibles para armar un ${MIX_PROFILE_LABELS[targetProfile]} sorpresa.`
      );
      return;
    }

    state.selectedFlavors = picked;
    state.justSubmitted = false;
    clearAlert();
    renderAll(true);
    triggerSpringClass(kraftSvg, 'gm-spring-pop');
    burstButtonConfetti(surpriseBtn, targetProfile === 'salado' ? 'salty' : 'party');

    showCandyToast({
      message: `¡Armamos un ${MIX_PROFILE_LABELS[targetProfile]} sorpresa de ${picked.length} sabor(es)!`,
      tone: 'sky',
    });
  }

  async function handleEditItemFromCart(item: MixItemDTO): Promise<void> {
    await productLookup.preload();

    const tier = getBagTierById(item.tierId);
    const hydratedFlavors: ProductDTO[] = [];

    for (const flavor of item.flavors) {
      const product = await productLookup.getById(flavor.productId);
      hydratedFlavors.push(
        product ?? createFallbackProductFromMixFlavor(flavor, item.profile)
      );
    }

    state.editingUid = item.uid;
    state.tier = tier;
    state.mode = isDoypackTier(tier) ? 'individual-80g' : 'mix-grande';
    if (!isDoypackTier(tier)) {
      state.lastLargeTierId = tier.id;
    }
    state.profile = requiresProfileSelection(tier)
      ? item.profile === 'salado'
        ? 'salado'
        : 'dulce-acido'
      : 'libre';
    state.selectedFlavors = hydratedFlavors;
    state.justSubmitted = false;

    setAlert(
      'info',
      `Editando tu bolsa de ${tier.label}. Modifica tus sabores y presiona "Guardar cambios".`
    );

    renderAll(true);
    root?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function submitMixToCart(): void {
    const is80gBatch = state.mode === 'individual-80g' && state.editingUid === null;

    if (is80gBatch) {
      const { entries, totalBags, totalClp } = getQuick80gTotals();
      if (totalBags === 0) return;

      const tier80 = getBagTierById('80g');
      const batchItems = entries.map((entry) => ({
        quantity: entry.quantity,
        item: buildMixItemDTO({
          tier: tier80,
          profile: 'libre',
          selectedFlavors: [entry.product],
        }),
      }));

      eventBus.emit('mix:loteAgregadoAlCarrito', { items: batchItems });

      state.quick80g.clear();
      state.preview80gProductId = null;
      state.justSubmitted = true;
      state.mobileSheetOpen = false;

      setAlert(
        'success',
        totalBags === 1
          ? `¡Agregamos 1 bolsita de 80 g (${formatClp(totalClp)}) al carrito!`
          : `¡Agregamos ${totalBags} bolsitas de 80 g (${formatClp(totalClp)}) al carrito!`
      );

      renderAll(true);
      burstButtonConfetti(mainCtaBtn, 'party');

      if (submitFeedbackTimer !== null) window.clearTimeout(submitFeedbackTimer);
      submitFeedbackTimer = window.setTimeout(() => {
        state.justSubmitted = false;
        renderActionBars();
      }, FEEDBACK_TIMEOUT_MS);
      return;
    }

    const validation = validateMixForCart({
      tier: state.tier,
      profile: state.profile,
      selectedFlavors: state.selectedFlavors,
    });

    if (!validation.canSubmit) {
      setAlert('error', validation.reason ?? 'Revisa tu selección antes de añadir.');
      return;
    }

    const effectiveProfile: MixProfile = requiresProfileSelection(state.tier)
      ? state.profile ?? 'dulce-acido'
      : 'libre';

    const wasEdit = state.editingUid !== null;
    const item = buildMixItemDTO({
      uid: state.editingUid,
      tier: state.tier,
      profile: effectiveProfile,
      selectedFlavors: state.selectedFlavors,
    });

    eventBus.emit('mix:agregadoAlCarrito', { item, isEdit: wasEdit });

    state.editingUid = null;
    state.selectedFlavors = [];
    state.justSubmitted = true;
    state.mobileSheetOpen = false;

    setAlert(
      'success',
      wasEdit
        ? `¡Actualizamos tu bolsa de ${item.tierId} en el carrito!`
        : `¡Agregamos tu bolsa de ${item.tierId} (${formatClp(item.priceClp)}) al carrito!`
    );

    renderAll(true);
    burstButtonConfetti(mainCtaBtn, effectiveProfile === 'salado' ? 'salty' : 'party');

    if (submitFeedbackTimer !== null) window.clearTimeout(submitFeedbackTimer);
    submitFeedbackTimer = window.setTimeout(() => {
      state.justSubmitted = false;
      renderActionBars();
    }, FEEDBACK_TIMEOUT_MS);
  }

  // Listeners de UI
  for (const tab of modeTabs) {
    tab.addEventListener('click', () => {
      const nextMode = tab.dataset.mbMode as BuilderMode | undefined;
      if (nextMode === 'individual-80g' || nextMode === 'mix-grande') {
        switchMode(nextMode);
      }
    });
  }

  for (const btn of tierButtons) {
    btn.addEventListener('click', () => {
      const tierId = btn.dataset.mbTier as BagSizeId | undefined;
      if (tierId && BAG_TIERS.some((t) => t.id === tierId)) {
        selectTier(tierId);
      }
    });
  }

  for (const btn of profileButtons) {
    btn.addEventListener('click', () => {
      const profileVal = btn.dataset.mbProfile as MixProfile | undefined;
      if (profileVal === 'dulce-acido' || profileVal === 'salado') {
        selectProfile(profileVal);
      }
    });
  }

  surpriseBtn?.addEventListener('click', () => {
    void handleSurpriseMix();
  });

  doypackClearBtn?.addEventListener('click', clearSelectedFlavors);
  clearAllBtn?.addEventListener('click', clearSelectedFlavors);
  cancelEditBtn?.addEventListener('click', cancelEditMode);
  alertCloseBtn?.addEventListener('click', clearAlert);
  mainCtaBtn?.addEventListener('click', submitMixToCart);
  mobileSubmitBtn?.addEventListener('click', submitMixToCart);

  mobileToggleBtn?.addEventListener('click', () => {
    state.mobileSheetOpen = !state.mobileSheetOpen;
    renderMobileSheet();
  });

  mobileSheetClose?.addEventListener('click', () => {
    state.mobileSheetOpen = false;
    renderMobileSheet();
  });

  // Suscripciones al EventBus
  eventBus.on('catalogo:saborSeleccionado', ({ productId }) => {
    void handleCatalogFlavorSelected(productId);
  });

  eventBus.on('catalogo:quitarSabor', ({ productId }) => {
    removeFlavorById(productId);
  });

  eventBus.on('catalogo:cantidad80gCambiada', ({ productId, delta }) => {
    void handleQuick80gQuantityChange(productId, delta);
  });

  eventBus.on('carrito:editarItem', ({ item }) => {
    void handleEditItemFromCart(item);
  });

  // Arranque inicial
  void productLookup.preload();
  renderAll(true);
  window.setTimeout(() => {
    emitMixContext();
  }, 0);
}
